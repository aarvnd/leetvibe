import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Session } from './store.js';

const execFileAsync = promisify(execFile);

export interface ChromiumBrowser {
  name: string;
  /** Folder under ~/Library/Application Support */
  dir: string;
  /** Keychain service that holds the cookie encryption password */
  keychainService: string;
}

export const CHROMIUM_BROWSERS: ChromiumBrowser[] = [
  { name: 'Chrome', dir: 'Google/Chrome', keychainService: 'Chrome Safe Storage' },
  { name: 'Brave', dir: 'BraveSoftware/Brave-Browser', keychainService: 'Brave Safe Storage' },
  { name: 'Arc', dir: 'Arc/User Data', keychainService: 'Arc Safe Storage' },
  { name: 'Dia', dir: 'Dia/User Data', keychainService: 'Dia Safe Storage' },
  { name: 'Edge', dir: 'Microsoft Edge', keychainService: 'Microsoft Edge Safe Storage' },
  { name: 'Chromium', dir: 'Chromium', keychainService: 'Chromium Safe Storage' },
];

interface CookieRow {
  name: string;
  host: string;
  value: string;
  encrypted: Buffer;
}

/** Cookie DB files of every profile of a browser. */
export function cookieFiles(browser: ChromiumBrowser): string[] {
  const root = path.join(os.homedir(), 'Library', 'Application Support', browser.dir);
  let profiles: string[];
  try {
    profiles = fs
      .readdirSync(root)
      .filter((entry) => entry === 'Default' || entry.startsWith('Profile '));
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const profile of profiles) {
    for (const rel of ['Cookies', path.join('Network', 'Cookies')]) {
      const file = path.join(root, profile, rel);
      if (fs.existsSync(file)) files.push(file);
    }
  }
  return files;
}

/** Copy a SQLite DB (the browser keeps the original locked) and run `read` on the copy. */
export async function withDbCopy<T>(
  file: string,
  read: (db: import('node:sqlite').DatabaseSync) => T,
): Promise<T> {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leetvibe-'));
  // The copy holds cookies: make sure it goes away even if the app is closed mid-read.
  const remove = () => fs.rmSync(tmpDir, { recursive: true, force: true });
  process.once('exit', remove);
  const copy = path.join(tmpDir, 'db.sqlite');
  try {
    fs.copyFileSync(file, copy);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(file + suffix)) fs.copyFileSync(file + suffix, copy + suffix);
    }
    const db = new DatabaseSync(copy);
    try {
      return read(db);
    } finally {
      db.close();
    }
  } finally {
    remove();
    process.removeListener('exit', remove);
  }
}

async function readRows(file: string): Promise<CookieRow[]> {
  return withDbCopy(file, (db) => {
    const rows = db
      .prepare(
        `SELECT name, host_key, value, encrypted_value FROM cookies
         WHERE (host_key = 'leetcode.com' OR host_key LIKE '%.leetcode.com')
           AND name IN ('LEETCODE_SESSION', 'csrftoken')
         ORDER BY creation_utc DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      name: String(row.name),
      host: String(row.host_key),
      value: String(row.value ?? ''),
      encrypted: Buffer.from((row.encrypted_value as Uint8Array | null) ?? new Uint8Array()),
    }));
  });
}

export function deriveKey(password: string): Buffer {
  return crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
}

/**
 * Decrypt a macOS Chromium cookie value ("v10" + AES-128-CBC).
 * Newer Chromium versions put SHA-256(host) in front of the plaintext; it is dropped if present.
 */
export function decryptCookie(encrypted: Buffer, key: Buffer, host: string): string {
  if (encrypted.length < 3 || encrypted.subarray(0, 3).toString('latin1') !== 'v10') {
    throw new Error('Unsupported cookie encryption format');
  }
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  let plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  const hostHash = crypto.createHash('sha256').update(host).digest();
  if (plain.length >= 32 && plain.subarray(0, 32).equals(hostHash)) {
    plain = plain.subarray(32);
  }
  return plain.toString('utf8');
}

async function keychainPassword(service: string): Promise<string> {
  const { stdout } = await execFileAsync('security', ['find-generic-password', '-w', '-s', service]);
  return stdout.trim();
}

/**
 * Sessions found in one Chromium-family browser (one per profile that has LeetCode cookies).
 * The Keychain is only asked when a profile actually has LeetCode cookies.
 */
export async function chromiumSessions(browser: ChromiumBrowser): Promise<Session[]> {
  const sessions: Session[] = [];
  let key: Buffer | null = null;
  for (const file of cookieFiles(browser)) {
    let rows: CookieRow[];
    try {
      rows = await readRows(file);
    } catch {
      continue;
    }
    const pick = (name: string) => rows.find((row) => row.name === name);
    const sessionRow = pick('LEETCODE_SESSION');
    const csrfRow = pick('csrftoken');
    if (!sessionRow || !csrfRow) continue;

    const decode = async (row: CookieRow): Promise<string> => {
      if (row.value) return row.value;
      key ??= deriveKey(await keychainPassword(browser.keychainService));
      return decryptCookie(row.encrypted, key, row.host);
    };
    try {
      sessions.push({ session: await decode(sessionRow), csrf: await decode(csrfRow) });
    } catch {
      // Keychain access denied or unknown format: skip this profile
    }
  }
  return sessions;
}
