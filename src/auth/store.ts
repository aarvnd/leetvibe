import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../lib/config.js';

export interface Session {
  session: string;
  csrf: string;
}

const SERVICE = 'leetvibe';
const isMac = process.platform === 'darwin';
const fallbackFile = (account: string) => path.join(configDir, `${account}.secret`);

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
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(fallbackFile(account), value, { mode: 0o600 });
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
