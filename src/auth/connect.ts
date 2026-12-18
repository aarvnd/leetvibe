import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { User } from '../api/queries.js';
import type { Session } from './store.js';

/**
 * Sign in through the LeetVibe Connect browser extension.
 *
 * LeetVibe opens a small page that it serves itself on 127.0.0.1. The extension sees that page,
 * shows its own "Connect?" box with the same short code the terminal shows, and only when the
 * person clicks Connect does it send the LeetCode session to this server. Nothing listens on the
 * network: the server is bound to the loopback address, takes one sign-in and closes.
 */

/** Chrome Web Store listing; Brave and other Chromium browsers install from it too. */
export const INSTALL_URL = 'https://chromewebstore.google.com/detail/leetvibe-connect/kgpoeacmgmkfjkhngellhhndedkemham';
/** Edge Add-ons listing, so Edge does not ask to allow another store first. */
export const EDGE_INSTALL_URL = 'https://microsoftedge.microsoft.com/addons/detail/leetvibe-connect/llpflpleflbcbbhiemohpkfhfipknlij';

/** The store listing for the browser that asked for the sign-in page. */
export function installUrl(userAgent: unknown): string {
  return typeof userAgent === 'string' && /\bEdg\//.test(userAgent) ? EDGE_INSTALL_URL : INSTALL_URL;
}
const TIMEOUT_MS = 5 * 60 * 1000;
const MAX_BODY = 16 * 1024;
const MAX_TRIES = 5;
// No 0/O, 1/I/L: the code is read from one screen and compared on another.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeCode(): string {
  return Array.from(crypto.randomBytes(4), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

export class ConnectCancelled extends Error {
  constructor() {
    super('Sign-in cancelled.');
  }
}

/** A browser extension's page, and nothing else, may hand over a session. */
export function isExtensionOrigin(origin: unknown): boolean {
  return typeof origin === 'string' && /^(chrome|moz|safari-web)-extension:\/\/[A-Za-z0-9-]{8,64}$/.test(origin);
}

function sameToken(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

function page(code: string, token: string, nonce: string, install: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="leetvibe-connect" content="${token}" data-code="${code}">
<title>LeetVibe sign-in</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0d1117; color: #e6edf3;
    font: 16px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  main { width: min(30rem, 88vw); }
  h1 { font-size: 1.25rem; margin: 0 0 1.25rem; }
  h1 b { background: #ffa116; color: #0d1117; padding: .1rem .5rem; margin-right: .5rem; }
  .code { font-size: 2.5rem; letter-spacing: .5rem; color: #ffa116; margin: .25rem 0 1.25rem; }
  p { margin: 0 0 .75rem; color: #9da7b3; }
  a.button { display: inline-block; background: #ffa116; color: #0d1117; padding: .6rem 1rem; text-decoration: none; font-weight: 700; }
  .good { color: #2cbb5d; }
  [hidden] { display: none; }
</style>
</head>
<body>
<main>
  <h1><b>LeetVibe</b>Sign in</h1>
  <p>Code shown in your terminal:</p>
  <div class="code">${code}</div>
  <section id="waiting"><p>Looking for the LeetVibe Connect extension…</p></section>
  <section id="found" hidden><p>A LeetVibe Connect window has opened. Check that it shows the same code, then click <b>Connect</b>.</p></section>
  <section id="missing" hidden>
    <p>This browser does not have the LeetVibe Connect extension yet. Add it once, and this page continues by itself.</p>
    <p><a class="button" href="${install}" target="_blank" rel="noopener">Get LeetVibe Connect</a></p>
  </section>
  <section id="done" hidden><p class="good">Signed in. You can close this tab and go back to your terminal.</p></section>
  <section id="closed" hidden><p>This sign-in has ended. Start it again from LeetVibe.</p></section>
</main>
<script nonce="${nonce}">
  const show = (id) => { for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id; };
  let state = 'waiting';
  // The extension marks the page when it sees it. Without the mark, offer the install link and
  // look again after a reload, so installing the extension needs no further click here.
  setTimeout(() => {
    if (state !== 'waiting') return;
    if (document.documentElement.dataset.leetvibeConnect) { state = 'found'; show('found'); }
    else { state = 'missing'; show('missing'); setTimeout(() => { if (state === 'missing') location.reload(); }, 4000); }
  }, 900);
  setInterval(async () => {
    try {
      const answer = await (await fetch('/status', { cache: 'no-store' })).json();
      if (answer.done) { state = 'done'; show('done'); }
    } catch { if (state !== 'done') { state = 'closed'; show('closed'); } }
  }, 1000);
</script>
</body>
</html>`;
}

export interface ConnectOptions {
  /** Check a session with LeetCode; returns the user only when it is really signed in. */
  verify: (session: Session) => Promise<User | null>;
  signal: AbortSignal;
  timeoutMs?: number;
}

export interface Connect {
  /** Shown in the terminal and in the extension's box, so the person can compare them */
  code: string;
  /** The local page to open in the browser */
  url: string;
  done: Promise<{ session: Session; user: User }>;
}

export async function startConnect(options: ConnectOptions): Promise<Connect> {
  const token = crypto.randomBytes(32).toString('hex');
  const code = makeCode();
  let finished = false;
  let tries = 0;
  let port = 0;
  let settle: { resolve: (value: { session: Session; user: User }) => void; reject: (error: Error) => void };
  const done = new Promise<{ session: Session; user: User }>((resolve, reject) => {
    settle = { resolve, reject };
  });

  const server = http.createServer((request, response) => {
    const send = (status: number, body: unknown, type = 'application/json') => {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      response.writeHead(status, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      });
      response.end(text);
    };
    // Only the address this server was started on: a page that points another name at
    // 127.0.0.1 must not be able to talk to it.
    if (request.headers.host !== `127.0.0.1:${port}`) return send(403, { ok: false });
    const path = (request.url ?? '').split('?')[0];

    if (request.method === 'GET' && path === '/') {
      const nonce = crypto.randomBytes(16).toString('base64');
      response.setHeader(
        'content-security-policy',
        `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'`,
      );
      return send(200, page(code, token, nonce, installUrl(request.headers['user-agent'])), 'text/html');
    }
    if (request.method === 'GET' && path === '/status') return send(200, { done: finished });
    if (request.method !== 'POST' || path !== '/session') return send(404, { ok: false });

    if (!isExtensionOrigin(request.headers.origin) || !sameToken(request.headers['x-leetvibe-token'], token)) {
      return send(403, { ok: false, error: 'Not allowed.' });
    }
    if (finished) return send(409, { ok: false, error: 'This sign-in is already finished.' });
    if (++tries > MAX_TRIES) return send(429, { ok: false, error: 'Too many tries. Start again from LeetVibe.' });

    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        send(413, { ok: false, error: 'Too large.' });
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (size > MAX_BODY) return;
      let session: Session;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        if (typeof body.session !== 'string' || typeof body.csrf !== 'string') throw new Error('shape');
        if (!/^[A-Za-z0-9._-]{20,4096}$/.test(body.session) || !/^[A-Za-z0-9]{16,128}$/.test(body.csrf)) {
          throw new Error('shape');
        }
        session = { session: body.session, csrf: body.csrf };
      } catch {
        return send(400, { ok: false, error: 'That does not look like a LeetCode session.' });
      }
      options
        .verify(session)
        .then((user) => {
          if (!user) {
            return send(200, { ok: false, error: 'LeetCode says this browser is not signed in. Sign in to leetcode.com and try again.' });
          }
          if (finished) return send(409, { ok: false, error: 'This sign-in is already finished.' });
          finished = true;
          send(200, { ok: true, username: user.username });
          settle.resolve({ session, user });
        })
        .catch(() => send(200, { ok: false, error: 'Could not reach LeetCode. Check your connection and try again.' }));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;

  const onAbort = () => settle.reject(new ConnectCancelled());
  const timer = setTimeout(
    () => settle.reject(new Error('Timed out waiting for the browser. Try again.')),
    options.timeoutMs ?? TIMEOUT_MS,
  );
  options.signal.addEventListener('abort', onAbort, { once: true });
  if (options.signal.aborted) onAbort();

  const cleanup = () => {
    clearTimeout(timer);
    options.signal.removeEventListener('abort', onAbort);
    // Leave the page a moment to learn that it is done, then stop listening.
    setTimeout(() => {
      server.close();
      server.closeAllConnections();
    }, finished ? 2500 : 0).unref();
  };
  done.then(cleanup, cleanup);

  return { code, url: `http://127.0.0.1:${port}/`, done };
}
