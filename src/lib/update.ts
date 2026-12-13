import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSyncExternalStore } from 'react';
import { configDir, ensureConfigDir } from './config.js';
import { VERSION } from './version.js';

/**
 * Keeps a globally installed LeetVibe up to date: on start it asks the npm registry (at most once
 * a day) for the latest version, installs it in the background, and the next start uses it.
 * Only the package name is sent. Turn it off with "autoUpdate": false in the config.
 */
const PACKAGE = 'leetvibe';
const DAY = 24 * 60 * 60 * 1000;
const stateFile = path.join(configDir, 'update.json');

export type UpdateState =
  | { kind: 'none' }
  | { kind: 'installing'; version: string }
  /** Installed by /update: the next start uses it */
  | { kind: 'ready'; version: string }
  /** A newer version exists but this copy cannot update itself (run from source, npx, auto-update off) */
  | { kind: 'available'; version: string };

/** Exactly x.y.z: the value is later passed to npm, so nothing else is accepted. */
export function parseVersion(text: unknown): [number, number, number] | null {
  const match = typeof text === 'string' ? text.match(/^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let index = 0; index < 3; index++) {
    if (a[index]! !== b[index]!) return a[index]! > b[index]!;
  }
  return false;
}

export function decide(input: {
  latest: string | null;
  current: string;
  enabled: boolean;
  /** Installed with `npm install -g`, so npm can replace it */
  global: boolean;
  /** Version a background install was already started for on an earlier start */
  attempted?: string | null;
}): UpdateState {
  if (!input.latest || !isNewer(input.latest, input.current)) return { kind: 'none' };
  // Still on the old version after an install was started: it did not work, so say so
  // (a notice that points at /update) instead of quietly trying again on every start.
  return input.enabled && input.global && input.attempted !== input.latest
    ? { kind: 'installing', version: input.latest }
    : { kind: 'available', version: input.latest };
}

async function latestVersion(fresh = false): Promise<string | null> {
  if (!fresh) try {
    const cached = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as { checkedAt?: number; latest?: string };
    if (typeof cached.checkedAt === 'number' && Date.now() - cached.checkedAt < DAY) {
      return parseVersion(cached.latest) ? cached.latest! : null;
    }
  } catch {
    // never checked
  }
  let latest: string | null = null;
  try {
    const response = await fetch(`https://registry.npmjs.org/${PACKAGE}/latest`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (response.ok) {
      const version = ((await response.json()) as { version?: unknown }).version;
      if (parseVersion(version)) latest = version as string;
    }
  } catch {
    return null; // offline: try again next start
  }
  remember({ checkedAt: Date.now(), latest });
  return latest;
}

interface Remembered {
  checkedAt?: number;
  latest?: string | null;
  attempted?: string;
}

function remembered(): Remembered {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Remembered;
  } catch {
    return {};
  }
}

function remember(patch: Remembered): void {
  try {
    ensureConfigDir();
    fs.writeFileSync(stateFile, JSON.stringify({ ...remembered(), ...patch }));
  } catch {
    // not being able to remember is harmless
  }
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const shell = process.platform === 'win32';

/** True when this copy lives in npm's global folder. */
function installedGlobally(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(npm, ['root', '-g'], { timeout: 10_000, shell }, (error, stdout) => {
      if (error) return resolve(false);
      try {
        const here = fs.realpathSync(fileURLToPath(import.meta.url));
        const root = fs.realpathSync(path.join(stdout.trim(), PACKAGE));
        resolve(here.startsWith(root + path.sep));
      } catch {
        resolve(false);
      }
    });
  });
}

let state: UpdateState = { kind: 'none' };
const listeners = new Set<() => void>();

export function useUpdate(): UpdateState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export type UpdateResult =
  | { kind: 'current' }
  | { kind: 'offline' }
  | { kind: 'busy'; version: string }
  | { kind: 'updated'; version: string }
  /** This copy cannot replace itself (run from source or npx) */
  | { kind: 'manual'; version: string }
  | { kind: 'failed'; version: string };

function publish(next: UpdateState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** The /update command: ask npm now, and install the newer version if there is one. */
export async function updateNow(): Promise<UpdateResult> {
  if (state.kind === 'installing') return { kind: 'busy', version: state.version };
  if (state.kind === 'ready') return { kind: 'updated', version: state.version };
  const latest = await latestVersion(true);
  if (!latest) return { kind: 'offline' };
  if (!isNewer(latest, VERSION)) return { kind: 'current' };
  if (!(await installedGlobally())) {
    publish({ kind: 'available', version: latest });
    return { kind: 'manual', version: latest };
  }
  publish({ kind: 'installing', version: latest });
  const ok = await new Promise<boolean>((resolve) => {
    execFile(npm, ['install', '-g', `${PACKAGE}@${latest}`], { timeout: 180_000, shell }, (error) => resolve(!error));
  });
  publish(ok ? { kind: 'ready', version: latest } : { kind: 'available', version: latest });
  return ok ? { kind: 'updated', version: latest } : { kind: 'failed', version: latest };
}

/** Call once at start. Never throws and never delays the app. */
export async function startAutoUpdate(enabled: boolean): Promise<void> {
  try {
    const latest = await latestVersion();
    if (!latest || !isNewer(latest, VERSION)) return;
    const attempted = remembered().attempted;
    state = decide({ latest, current: VERSION, enabled, global: enabled && (await installedGlobally()), attempted });
    if (state.kind === 'installing') {
      remember({ attempted: state.version });
      // The exact version that was checked, not "latest": what is installed is what was announced.
      spawn(npm, ['install', '-g', `${PACKAGE}@${state.version}`], { stdio: 'ignore', detached: true, shell })
        .on('error', () => {})
        .unref();
    }
    for (const listener of listeners) listener();
  } catch {
    // an update problem must never break the app
  }
}
