import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { configDir, ensureConfigDir } from '../lib/config.js';

export interface Session {
  session: string;
  csrf: string;
}

const SERVICE = 'leetvibe';
const isMac = process.platform === 'darwin';
const fallbackFile = (account: string) => path.join(configDir, `${account}.secret`);

/** Where secrets are kept on this system, for honest wording in the UI. */
export function secretsPlace(): string {
  return isMac ? 'your macOS keychain' : `a plain file only your user can read (${configDir})`;
}

/** Replace a file's content so that it is never readable by others, even for a moment. */
function writePrivate(file: string, value: string): void {
  ensureConfigDir();
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  // O_EXCL: never reuse something already there. O_NOFOLLOW: never write through a link.
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(temp, flags, 0o600);
  try {
    if (process.platform !== 'win32') fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, value);
  } finally {
    fs.closeSync(fd);
  }
  // rename replaces a link at `file` itself instead of following it
  fs.renameSync(temp, file);
}

/** macOS: Keychain. Elsewhere: a 0600 file in the config folder. */
export function getSecret(account: string): string | null {
  try {
    if (isMac) {
      return execFileSync('security', ['find-generic-password', '-a', account, '-s', SERVICE, '-w'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    }
    return fs.readFileSync(fallbackFile(account), 'utf8').trim();
  } catch {
    return null;
  }
}

export function setSecret(account: string, value: string): void {
  if (isMac) {
    // The secret goes in through stdin, as hex: a command-line argument can be read by other
    // programs on the machine (ps) while the command runs.
    const hex = Buffer.from(value, 'utf8').toString('hex');
    execFileSync('security', ['-i'], {
      input: `add-generic-password -U -a ${account} -s ${SERVICE} -X ${hex}\n`,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    if (getSecret(account) !== value.trim()) throw new Error('Could not save to the keychain.');
    return;
  }
  writePrivate(fallbackFile(account), value);
}

export function deleteSecret(account: string): void {
  try {
    if (isMac) {
      execFileSync('security', ['delete-generic-password', '-a', account, '-s', SERVICE], {
        stdio: 'ignore',
      });
    } else {
      fs.rmSync(fallbackFile(account), { force: true });
    }
  } catch {
    // nothing stored
  }
}

const SESSION = 'leetcode-session';
export const GITHUB_TOKEN = 'github-token';

export function loadSession(): Session | null {
  const raw = getSecret(SESSION);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Session>;
    if (typeof value.session === 'string' && typeof value.csrf === 'string') {
      return { session: value.session, csrf: value.csrf };
    }
  } catch {
    // fall through
  }
  return null;
}

export function saveSession(session: Session): void {
  setSecret(SESSION, JSON.stringify(session));
}

export function clearSession(): void {
  deleteSecret(SESSION);
}
