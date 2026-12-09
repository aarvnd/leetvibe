import { spawn } from 'node:child_process';

/**
 * "Sign in with GitHub" for a terminal app (OAuth device flow): the app shows a short code,
 * the user types it on github.com in their browser and approves, and GitHub hands the app a token.
 * No secret is involved, only the public client id of the LeetVibe OAuth app.
 */
const BUILT_IN_CLIENT_ID = 'Ov23lieyWV1mz1MDCdWg';

export function githubClientId(): string {
  return process.env.LEETVIBE_GITHUB_CLIENT_ID?.trim() || BUILT_IN_CLIENT_ID;
}

export interface DeviceLogin {
  deviceCode: string;
  /** What the user types on GitHub, e.g. WDJB-MJHT */
  userCode: string;
  url: string;
  /** Seconds between checks */
  interval: number;
  expiresAt: number;
}

async function post(url: string, body: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'leetvibe' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`GitHub sign-in failed (HTTP ${response.status}).`);
  return (await response.json()) as Record<string, unknown>;
}

const DEVICE_PAGE = 'https://github.com/login/device';

function safeUrl(value: unknown): string {
  return typeof value === 'string' && /^https:\/\/github\.com\/[\w\-./?=&%]*$/.test(value) ? value : DEVICE_PAGE;
}

export async function startDeviceLogin(clientId: string): Promise<DeviceLogin> {
  // "repo" is the smallest classic scope that can push to a private repo.
  const data = await post('https://github.com/login/device/code', { client_id: clientId, scope: 'repo' });
  if (typeof data.device_code !== 'string' || typeof data.user_code !== 'string') {
    throw new Error(String(data.error_description ?? 'GitHub did not start the sign-in.'));
  }
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    // Only ever open a github.com page, whatever the response says.
    url: safeUrl(data.verification_uri),
    interval: Number(data.interval ?? 5),
    expiresAt: Date.now() + Number(data.expires_in ?? 900) * 1000,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the user approves in the browser, then returns the token. */
export async function waitForDeviceLogin(
  clientId: string,
  login: DeviceLogin,
  options: { isCancelled?: () => boolean; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<string> {
  const wait = options.wait ?? sleep;
  let interval = login.interval;
  while (Date.now() < login.expiresAt) {
    await wait(interval * 1000);
    if (options.isCancelled?.()) throw new Error('Sign-in cancelled.');
    const data = await post('https://github.com/login/oauth/access_token', {
      client_id: clientId,
      device_code: login.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (typeof data.access_token === 'string') return data.access_token;
    if (data.error === 'authorization_pending') continue;
    if (data.error === 'slow_down') {
      interval = Number(data.interval ?? interval + 5);
      continue;
    }
    if (data.error === 'access_denied') throw new Error('You declined the request on GitHub.');
    if (data.error === 'expired_token') break;
    throw new Error(String(data.error_description ?? data.error ?? 'GitHub sign-in failed.'));
  }
  throw new Error('The code expired before it was approved. Try again.');
}

/** Opens a page in the default browser; returns false when that is not possible. */
export function openBrowser(url: string): boolean {
  if (!url.startsWith('https://github.com/')) return false;
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    spawn(command as string, args as string[], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
    return true;
  } catch {
    return false;
  }
}
