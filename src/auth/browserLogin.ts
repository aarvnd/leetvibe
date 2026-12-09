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
 * Step 1: it starts a Chromium browser that is already installed, with an empty profile of its
 * own, on LeetCode's sign-in page. That window is a plain browser nothing controls, so every way
 * of signing in works in it, Google included. The person signs in and closes the window.
 * Step 2: it starts the same profile once more, hidden, and reads the LeetCode cookies over the
 * browser's debugging pipe. Nothing is read from the person's normal profile, and no network port
 * is opened: the pipe is two file handles only this process holds. Then the profile is deleted.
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
      { name: 'Dia', paths: app('Dia') },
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

/** Every installed browser a sign-in window can use, so the person can pick one. */
export function findLoginBrowsers(): LoginBrowser[] {
  const found: LoginBrowser[] = [];
  for (const candidate of browserCandidates(process.platform, process.env, os.homedir())) {
    for (const file of candidate.paths) {
      try {
        if (fs.statSync(file).isFile()) {
          found.push({ name: candidate.name, path: file });
          break;
        }
      } catch {
        // not installed here
      }
    }
  }
  return found;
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
const TIMEOUT_MS = 15 * 60 * 1000;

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
  /** Called when the window was closed and the session is being read. */
  onReading?: () => void;
}

const COMMON_FLAGS = ['--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-mode'];

/** Step 1: a plain window. Resolves when the person closes it. */
function signInWindow(browser: LoginBrowser, profile: string, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(browser.path, [`--user-data-dir=${profile}`, ...COMMON_FLAGS, '--new-window', LOGIN_URL], {
      stdio: 'ignore',
    });
    let failure: Error | null = null;
    const stop = (error: Error) => {
      failure = error;
      child.kill();
    };
    const onAbort = () => stop(new LoginCancelled());
    const timer = setTimeout(() => stop(new Error('Timed out waiting for the sign-in. Try again.')), TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    const done = (error: Error | null) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    child.once('error', (error) => done(failure ?? error));
    child.once('exit', () => done(failure));
    if (signal.aborted) onAbort();
  });
}

/** Step 2: open the profile again without a window and read its cookies. */
async function readCookies(browser: LoginBrowser, profile: string): Promise<BrowserCookie[]> {
  const child: ChildProcess = spawn(
    browser.path,
    ['--remote-debugging-pipe', '--headless=new', `--user-data-dir=${profile}`, ...COMMON_FLAGS, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true },
  );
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

  const call = <T>(method: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('The browser did not answer.'));
      }, 5000);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result as T);
      });
      toBrowser.write(`${JSON.stringify({ id, method, params: {} })}\0`);
    });

  let exited = false;
  const exit = new Promise<void>((resolve) => {
    const finish = () => {
      exited = true;
      resolve();
    };
    child.once('exit', finish);
    child.once('error', finish);
  });

  try {
    // The browser needs a moment to start; ask until it answers.
    for (let attempt = 0; attempt < 6 && !exited; attempt++) {
      try {
        return (await call<{ cookies: BrowserCookie[] }>('Storage.getCookies')).cookies;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw new Error(`Could not read the session from ${browser.name}. Try again, or paste the cookies.`);
  } finally {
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
  }
}

/** Open the sign-in window, wait until the person closes it, and take the session from it. */
export async function browserLogin(options: BrowserLoginOptions): Promise<{ session: Session; user: User }> {
  ensureConfigDir();
  const profile = fs.mkdtempSync(path.join(configDir, 'signin-'));
  if (process.platform !== 'win32') fs.chmodSync(profile, 0o700);
  try {
    await signInWindow(options.browser, profile, options.signal);
    options.onReading?.();
    const session = pickSession(await readCookies(options.browser, profile));
    const user = session ? await options.verify(session) : null;
    if (!session || !user) {
      throw new Error('You were not signed in when the window closed. Sign in to LeetCode first, then close the window.');
    }
    return { session, user };
  } finally {
    removeProfile(profile);
  }
}
