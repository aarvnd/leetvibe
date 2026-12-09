import { execFile, execFileSync } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** What was done about a rate limit. 'gave-up' = nothing left to try. */
export type Relief = 'warp' | 'family' | 'waited' | 'gave-up';

/** Pauses before trying again when there is no other route, in seconds */
export const WAITS = [60, 120, 240];

export interface NetworkDeps {
  /** Path of Cloudflare's warp-cli, if WARP is installed */
  findWarp: () => string | null;
  run: (command: string, args: string[]) => Promise<string>;
  /** Called with a function that must run when the app closes */
  onExit: (restore: () => void) => void;
  /** Address families (4, 6) this machine can use to reach LeetCode */
  families: () => Promise<Set<number>>;
  getOrder: () => string;
  setOrder: (order: 'ipv4first' | 'ipv6first') => void;
  wait: (ms: number) => Promise<void>;
}

function findWarp(): string | null {
  const name = process.platform === 'win32' ? 'warp-cli.exe' : 'warp-cli';
  const places = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    '/usr/local/bin',
    '/usr/bin',
    '/Applications/Cloudflare WARP.app/Contents/Resources',
    'C:\\Program Files\\Cloudflare\\Cloudflare WARP',
  ];
  for (const dir of places) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

const real: NetworkDeps = {
  findWarp,
  run: async (command, args) => (await execFileAsync(command, args, { timeout: 10_000 })).stdout,
  onExit: (restore) => void process.once('exit', restore),
  families: async () => {
    const found = await dns.promises.lookup('leetcode.com', { all: true }).catch(() => []);
    return new Set(found.map((entry) => entry.family));
  },
  getOrder: () => dns.getDefaultResultOrder(),
  setOrder: (order) => dns.setDefaultResultOrder(order),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const connected = (status: string) => /\bConnected\b/.test(status);

/** Turn WARP on if it is installed and off. false = not installed, already on, or it would not connect. */
async function connectWarp(deps: NetworkDeps): Promise<boolean> {
  const bin = deps.findWarp();
  if (!bin) return false;
  try {
    // Already on: leave the user's VPN alone.
    if (connected(await deps.run(bin, ['status']))) return false;
    await deps.run(bin, ['connect']);
    for (let attempt = 0; attempt < 15; attempt++) {
      await deps.wait(1000);
      if (connected(await deps.run(bin, ['status']))) {
        // The app switched it on, so the app switches it off again when it closes.
        deps.onExit(() => {
          try {
            execFileSync(bin, ['disconnect'], { stdio: 'ignore', timeout: 5000 });
          } catch {
            // nothing more to do while closing
          }
        });
        return true;
      }
    }
  } catch {
    // warp-cli is there but not usable (not registered, service stopped)
  }
  return false;
}

/**
 * Makes the function a long job calls when LeetCode keeps answering 429.
 * Each call tries the next thing: WARP (only if installed and off), then the other IP family
 * (needs nothing installed, but the network must have both), then waiting 1, 2 and 4 minutes.
 * LeetCode may limit by account instead of by address; then only the waiting helps.
 */
export function createReliever(options: { warp?: boolean } = {}, deps: NetworkDeps = real) {
  let triedWarp = false;
  let triedFamily = false;
  let waits = 0;
  return async (hooks: { onNote: (note: string) => void; isCancelled: () => boolean }): Promise<Relief> => {
    if (!triedWarp) {
      triedWarp = true;
      if (options.warp !== false && (await connectWarp(deps))) {
        hooks.onNote('rate limited · WARP turned on');
        return 'warp';
      }
    }
    if (!triedFamily) {
      triedFamily = true;
      const families = await deps.families();
      if (families.has(4) && families.has(6)) {
        deps.setOrder(deps.getOrder() === 'ipv4first' ? 'ipv6first' : 'ipv4first');
        hooks.onNote('rate limited · switched IP route');
        return 'family';
      }
    }
    if (waits >= WAITS.length) return 'gave-up';
    for (let left = WAITS[waits++]!; left > 0 && !hooks.isCancelled(); left--) {
      if (left % 10 === 0) hooks.onNote(`rate limited · continues in ${left}s`);
      await deps.wait(1000);
    }
    return 'waited';
  };
}
