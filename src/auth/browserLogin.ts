import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { User } from '../api/queries.js';
import { configDir, ensureConfigDir } from '../lib/config.js';
import type { Session } from './store.js';

/**
 * Sign in through a browser window that LeetVibe opens itself.
 *
 * It starts a Chromium browser that is already installed, with an empty profile of its own, on
 * LeetCode's sign-in page. Because LeetVibe started that window, the browser lets it read that
 * window's cookies over its debugging pipe. Nothing is read from the person's normal profile, and
 * no network port is opened: the pipe is two file handles only this process holds.
 */

export interface LoginBrowser {
  name: string;
  path: string;
}

interface Candidate {
  name: string;
  paths: string[];
}

/** Where the supported browsers live, in order of preference. Pure, so it can be tested. */
export function browserCandidates(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  home: string,
): Candidate[] {
  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env['LOCALAPPDATA']].filter(
      (root): root is string => Boolean(root),
    );
    const under = (...parts: string[]) => roots.map((root) => path.win32.join(root, ...parts));
    return [
      { name: 'Chrome', paths: under('Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Edge', paths: under('Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Brave', paths: under('BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
      { name: 'Chromium', paths: under('Chromium', 'Application', 'chrome.exe') },
    ];
  }
  if (platform === 'darwin') {
    const app = (name: string, binary = name) =>
      ['/Applications', path.join(home, 'Applications')].map((root) =>
        path.join(root, `${name}.app`, 'Contents', 'MacOS', binary),
      );
    return [
      { name: 'Chrome', paths: app('Google Chrome') },
      { name: 'Edge', paths: app('Microsoft Edge') },
      { name: 'Brave', paths: app('Brave Browser') },
      { name: 'Chromium', paths: app('Chromium') },
    ];
  }
  const dirs = (env['PATH'] ?? '').split(':').filter(Boolean);
  const onPath = (...names: string[]) => names.flatMap((name) => dirs.map((dir) => path.join(dir, name)));
  return [
    { name: 'Chrome', paths: onPath('google-chrome', 'google-chrome-stable') },
    { name: 'Edge', paths: onPath('microsoft-edge', 'microsoft-edge-stable') },
    { name: 'Brave', paths: onPath('brave-browser', 'brave') },
    { name: 'Chromium', paths: onPath('chromium', 'chromium-browser') },
  ];
}

/** The browser a sign-in window would use, or null when none is installed. */
export function findLoginBrowser(): LoginBrowser | null {
  for (const candidate of browserCandidates(process.platform, process.env, os.homedir())) {
    for (const file of candidate.paths) {
      try {
        if (fs.statSync(file).isFile()) return { name: candidate.name, path: file };
      } catch {
        // not installed here
      }
    }
  }
  return null;
}

export interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
}

/** The LeetCode session in a list of browser cookies, once both cookies are there. */
export function pickSession(cookies: BrowserCookie[]): Session | null {
  const value = (name: string) =>
    cookies.find(
      (cookie) =>
        cookie.name === name &&
        (cookie.domain === 'leetcode.com' || cookie.domain.endsWith('.leetcode.com')) &&
        cookie.value.length > 0,
    )?.value;
  const session = value('LEETCODE_SESSION');
  const csrf = value('csrftoken');
  return session && csrf ? { session, csrf } : null;
}

/** Split the debugging pipe's stream into messages: each one ends with a zero byte. */
export function splitFrames(buffer: Buffer): { frames: string[]; rest: Buffer } {
  const frames: string[] = [];
  let start = 0;
  for (let end = buffer.indexOf(0, start); end !== -1; end = buffer.indexOf(0, start)) {
    frames.push(buffer.subarray(start, end).toString('utf8'));
    start = end + 1;
  }
  return { frames, rest: buffer.subarray(start) };
}

export class LoginCancelled extends Error {
  constructor() {
    super('Sign-in cancelled.');
  }
}

const LOGIN_URL = 'https://leetcode.com/accounts/login/';
const POLL_MS = 1000;
const TIMEOUT_MS = 10 * 60 * 1000;

function removeProfile(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch {
    // the browser may still hold a file for a moment; it is an empty throwaway profile
  }
}

export interface BrowserLoginOptions {
  browser: LoginBrowser;
  /** Check a session with LeetCode; returns the user only when it is really signed in. */
  verify: (session: Session) => Promise<User | null>;
  signal: AbortSignal;
  /** For tests: accept the cookies as soon as they exist, signed in or not. */
  url?: string;
}

/** Open the sign-in window and wait until the person has signed in. */
export async function browserLogin(options: BrowserLoginOptions): Promise<{ session: Session; user: User }> {
  ensureConfigDir();
  const profile = fs.mkdtempSync(path.join(configDir, 'signin-'));
  if (process.platform !== 'win32') fs.chmodSync(profile, 0o700);

  let child: ChildProcess;
  try {
    child = spawn(
      options.browser.path,
      [
        '--remote-debugging-pipe',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--new-window',
        options.url ?? LOGIN_URL,
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: false },
    );
  } catch (cause) {
    removeProfile(profile);
    throw cause;
  }
  const toBrowser = child.stdio[3] as Writable;
  const fromBrowser = child.stdio[4] as Readable;

  let nextId = 1;
  const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  let pending: Buffer = Buffer.alloc(0);
  fromBrowser.on('data', (chunk: Buffer) => {
    const { frames, rest } = splitFrames(Buffer.concat([pending, chunk]));
    pending = rest;
    for (const frame of frames) {
      try {
        const message = JSON.parse(frame) as { id?: number; result?: unknown; error?: { message: string } };
        if (message.id !== undefined) {
          waiting.get(message.id)?.(message);
          waiting.delete(message.id);
        }
      } catch {
        // not a message we asked for
      }
    }
  });
  toBrowser.on('error', () => {});
  fromBrowser.on('error', () => {});

  const call = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('The browser did not answer.'));
      }, 8000);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result as T);
      });
      toBrowser.write(`${JSON.stringify({ id, method, params })}\0`);
    });

  let exited = false;
  const exit = new Promise<void>((resolve) => {
    child.once('exit', () => {
      exited = true;
      resolve();
    });
    child.once('error', () => {
      exited = true;
      resolve();
    });
  });

  const close = async () => {
    if (!exited) {
      try {
        await call('Browser.close');
      } catch {
        // already going away
      }
      const killer = setTimeout(() => {
        if (!exited) child.kill();
      }, 3000);
      await exit;
      clearTimeout(killer);
    }
    removeProfile(profile);
  };

  try {
    const started = Date.now();
    let checked = '';
    for (;;) {
      if (options.signal.aborted) throw new LoginCancelled();
      if (exited) throw new Error('The browser window was closed before you signed in.');
      if (Date.now() - started > TIMEOUT_MS) throw new Error('Timed out waiting for the sign-in. Try again.');

      let cookies: BrowserCookie[] = [];
      try {
        cookies = (await call<{ cookies: BrowserCookie[] }>('Storage.getCookies')).cookies;
      } catch {
        // the browser is still starting, or is closing: the checks above decide
      }
      const session = pickSession(cookies);
      // LeetCode can set these cookies before the sign-in is finished, so ask it who this is,
      // once for every new cookie value.
      if (session && session.session !== checked) {
        checked = session.session;
        try {
          const user = await options.verify(session);
          if (user) return { session, user };
        } catch {
          checked = '';
        }
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    await close();
  }
}
