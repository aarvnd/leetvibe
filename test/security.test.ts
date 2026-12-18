import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { detectAi, isLoopback, serverPlace } from '../src/ai/local.js';
import { renderProblem } from '../src/lib/render.js';
import { assertProblemRef, clean, cleanDeep, insideRoot } from '../src/lib/text.js';
import { decide, isNewer, parseVersion } from '../src/lib/update.js';
import { problemDir } from '../src/lib/workspace.js';
import { startDeviceLogin } from '../src/sync/device.js';
import { assertBranch, GitBackend, safeTarget } from '../src/sync/git.js';
import { toItem } from '../src/sync/index.js';
import { filesFor, readme, type SyncItem } from '../src/sync/layout.js';

const item: SyncItem = {
  id: '1',
  slug: 'two-sum',
  title: 'Two Sum',
  difficulty: 'Easy',
  content: '<p>x</p>',
  lang: 'python3',
  code: 'pass',
  runtime: '1 ms',
  memory: '1 MB',
  runtimePercentile: null,
  memoryPercentile: null,
};

describe('text from outside cannot drive the terminal', () => {
  it('removes escape sequences, keeps tabs and newlines', () => {
    expect(clean('a\x1b]52;c;ZXZpbA==\x07b\tc\nd\x9b31m')).toBe('a]52;c;ZXZpbA==b\tc\nd31m');
    expect(cleanDeep({ a: ['\x1b[2Jx'], b: { c: 'ok\x07' }, n: 3 })).toEqual({ a: ['[2Jx'], b: { c: 'ok' }, n: 3 });
  });

  it('cleans a statement after HTML entities are decoded', () => {
    const lines = renderProblem('<p>hi&#27;]52;c;ZXZpbA==&#7; there</p>', 80).join('\n');
    expect(lines).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
    expect(lines).toContain('hi');
  });
});

describe('names from LeetCode cannot leave their folder', () => {
  it('refuses odd ids and slugs', () => {
    expect(() => assertProblemRef('1', 'two-sum')).not.toThrow();
    for (const slug of ['../../.config/autostart', 'a/b', 'a(b', '', '-x', 'A']) {
      expect(() => assertProblemRef('1', slug)).toThrow();
    }
    expect(() => assertProblemRef('1/..', 'two-sum')).toThrow();
    expect(() => filesFor({ ...item, slug: '../x' }, [])).toThrow();
    expect(() => problemDir({ lang: 'python3', editor: '', workspace: '/tmp/w' }, { id: '1', slug: '../../x' })).toThrow();
    expect(() => insideRoot('/tmp/w', '../x')).toThrow();
    expect(insideRoot('/tmp/w', 'a/b')).toBe(path.resolve('/tmp/w/a/b'));
  });

  it('escapes the title and leaves premium statements out of the README', () => {
    expect(readme({ ...item, title: '<img src=x onerror=1>' })).toContain('&lt;img src=x onerror=1&gt;');
    const premium = toItem(
      { id: '1', slug: 'two-sum', title: 'T', difficulty: 'Easy', content: '<p>paid text</p>', paidOnly: true },
      item,
    );
    expect(readme(premium)).not.toContain('paid text');
  });
});

describe('git mode', () => {
  it('refuses branch names that git would read as options', () => {
    for (const branch of ['main', 'feature/x-1', 'v1.2']) expect(() => assertBranch(branch)).not.toThrow();
    for (const branch of ['--upload-pack=touch /tmp/pwned', '-x', '', 'a..b', 'a b', 'x/']) {
      expect(() => assertBranch(branch)).toThrow();
    }
    expect(() => new GitBackend('/tmp/none', '--upload-pack=x')).toThrow();
  });

  it('does not write through a symlink in the repo', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leetvibe-sec-'));
    try {
      const repo = path.join(root, 'repo');
      const outside = path.join(root, 'outside');
      fs.mkdirSync(path.join(repo, '1-two-sum'), { recursive: true });
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, 'bashrc'), 'precious');
      fs.symlinkSync(path.join(outside, 'bashrc'), path.join(repo, '1-two-sum', 'two-sum.py'));
      fs.symlinkSync(outside, path.join(repo, '2-add'));
      expect(() => safeTarget(repo, '1-two-sum/two-sum.py')).toThrow(/link/);
      expect(() => safeTarget(repo, '2-add/README.md')).toThrow(/link/);
      expect(() => safeTarget(repo, '../outside/x')).toThrow();
      expect(safeTarget(repo, '3-new/new.py')).toBe(path.join(fs.realpathSync(root), 'repo', '3-new', 'new.py').replace(fs.realpathSync(root), root));
      expect(fs.readFileSync(path.join(outside, 'bashrc'), 'utf8')).toBe('precious');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('sign-in and AI hosts', () => {
  it('only opens github.com pages', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ device_code: 'd', user_code: 'U', verification_uri: 'https://evil.example/login & calc' }),
    }));
    expect((await startDeviceLogin('c')).url).toBe('https://github.com/login/device');
    vi.unstubAllGlobals();
  });

  it('treats only this machine as local and refuses a remote server without allowRemote', async () => {
    expect(isLoopback('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLoopback('http://localhost:1234/v1')).toBe(true);
    expect(isLoopback('http://[::1]:8080/v1')).toBe(true);
    expect(isLoopback('http://127.0.0.1.evil.example/v1')).toBe(false);
    expect(isLoopback('https://api.example.com/v1')).toBe(false);
    expect(serverPlace('https://api.example.com/v1')).toBe('REMOTE server: api.example.com');
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return { ok: true, json: async () => ({ data: url.includes('example') ? [{ id: 'm\x1b]0;x\x07' }] : [] }) };
    });
    const none = async () => null;
    expect(await detectAi({ baseUrl: 'https://api.example.com/v1', model: '' }, none)).toBeNull();
    const mac = { name: 'Apple Intelligence', baseUrl: 'apple://on-device', model: 'on-device model', models: ['on-device model'] };
    expect(await detectAi({ baseUrl: 'https://api.example.com/v1', model: '' }, async () => mac)).toEqual(mac);
    expect(asked.some((url) => url.includes('example'))).toBe(false);
    const allowed = await detectAi({ baseUrl: 'https://api.example.com/v1', model: '', allowRemote: true });
    expect(allowed?.models).toEqual(['m]0;x']);
    vi.unstubAllGlobals();
  });
});

describe('auto update', () => {
  it('accepts only plain x.y.z versions', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    for (const bad of ['1.2', '1.2.3-beta', '1.2.3 && rm -rf ~', 'latest', '', null, 5]) {
      expect(parseVersion(bad)).toBeNull();
    }
  });

  it('never goes backwards or sideways', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.0.9', '0.1.0')).toBe(false);
    expect(isNewer('9.9.9; evil', '0.1.0')).toBe(false);
  });

  it('installs only a global npm copy with auto-update on; otherwise it just tells', () => {
    const base = { latest: '0.2.0', current: '0.1.0' };
    expect(decide({ ...base, enabled: true, global: true })).toEqual({ kind: 'installing', version: '0.2.0' });
    expect(decide({ ...base, enabled: false, global: true })).toEqual({ kind: 'available', version: '0.2.0' });
    expect(decide({ ...base, enabled: true, global: false })).toEqual({ kind: 'available', version: '0.2.0' });
    // An install for this version was already started and this is still the old version: do not try again.
    expect(decide({ ...base, enabled: true, global: true, attempted: '0.2.0' })).toEqual({ kind: 'available', version: '0.2.0' });
    expect(decide({ ...base, enabled: true, global: true, attempted: '0.1.9' })).toEqual({ kind: 'installing', version: '0.2.0' });
    expect(decide({ latest: null, current: '0.1.0', enabled: true, global: true })).toEqual({ kind: 'none' });
    expect(decide({ latest: '0.1.0', current: '0.1.0', enabled: true, global: true })).toEqual({ kind: 'none' });
  });
});

describe('/update command', () => {
  it('is in the command menu', async () => {
    const { COMMANDS } = await import('../src/ui/Prompt.js');
    expect(COMMANDS.some((command) => command.name === 'update')).toBe(true);
  });
});

describe('pasted sign-in text', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiYSJ9.c2lnbmF0dXJlLXZhbHVl';
  const csrf = 'AbCdEf0123456789AbCdEf0123456789';
  it('finds both cookies in a Cookie header and in a cURL command', async () => {
    const { parsePasted } = await import('../src/auth/paste.js');
    expect(parsePasted(`gr_user_id=1; csrftoken=${csrf}; LEETCODE_SESSION=${jwt}; _ga=GA1.2`)).toEqual({ session: jwt, csrf });
    expect(parsePasted(`curl 'https://leetcode.com/' \\\n  -H 'cookie: LEETCODE_SESSION=${jwt}; csrftoken=${csrf}' \\\n  -H 'x: y'`)).toEqual({ session: jwt, csrf });
    expect(parsePasted(`curl ^"https://leetcode.com/^" -b ^"csrftoken=${csrf}; LEETCODE_SESSION=${jwt}^"`)).toEqual({ session: jwt, csrf });
  });
  it('takes a bare token as the session and rejects other text', async () => {
    const { parsePasted } = await import('../src/auth/paste.js');
    expect(parsePasted(jwt)).toEqual({ session: jwt });
    expect(parsePasted('hello there')).toEqual({});
    expect(parsePasted(`csrftoken=${csrf}`)).toEqual({ session: undefined, csrf });
  });
});

describe('extension sign-in server', () => {
  const session = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiYSJ9.c2lnbmF0dXJl';
  const csrf = 'AbCdEf0123456789AbCdEf0123456789';
  const user = { isSignedIn: true, username: 'tester', isPremium: false };
  const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const start = async (verify = async () => user as never) => {
    const { startConnect } = await import('../src/auth/connect.js');
    const controller = new AbortController();
    const connect = await startConnect({ verify, signal: controller.signal });
    connect.done.catch(() => {});
    const html = await (await fetch(connect.url)).text();
    const token = html.match(/name="leetvibe-connect" content="([0-9a-f]{64})"/)![1]!;
    const post = (headers: Record<string, string>, body: unknown = { session, csrf }) =>
      fetch(`${connect.url}session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    return { connect, controller, token, post, html };
  };

  it('shows the same code on the page and listens on loopback only', async () => {
    const { connect, controller, html } = await start();
    expect(connect.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(connect.code).toMatch(/^[A-HJKMNP-Z2-9]{4}$/);
    expect(html).toContain(`data-code="${connect.code}"`);
    controller.abort();
    await expect(connect.done).rejects.toThrow('cancelled');
  });

  it('offers the Edge listing to Edge and the Chrome listing to other browsers', async () => {
    const { connect, controller, html } = await start();
    const { INSTALL_URL, EDGE_INSTALL_URL } = await import('../src/auth/connect.js');
    const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
    const inEdge = await (await fetch(connect.url, { headers: { 'user-agent': edge } })).text();
    expect(inEdge).toContain(`href="${EDGE_INSTALL_URL}"`);
    expect(inEdge).not.toContain(INSTALL_URL);
    expect(html).toContain(`href="${INSTALL_URL}"`);
    expect(html).not.toContain(EDGE_INSTALL_URL);
    controller.abort();
    await expect(connect.done).rejects.toThrow('cancelled');
  });

  it('refuses a web page, a wrong token and a wrong host', async () => {
    const { connect, controller, token, post } = await start();
    expect((await post({ origin: 'https://evil.example', 'x-leetvibe-token': token })).status).toBe(403);
    const { isExtensionOrigin } = await import('../src/auth/connect.js');
    expect(isExtensionOrigin('safari-web-extension://1A2B3C4D-AAAA-BBBB-CCCC-1234567890AB')).toBe(true);
    expect(isExtensionOrigin('https://safari-web-extension.example')).toBe(false);
    expect((await post({ 'x-leetvibe-token': token })).status).toBe(403);
    expect((await post({ origin, 'x-leetvibe-token': 'a'.repeat(64) })).status).toBe(403);
    expect((await post({ origin, 'x-leetvibe-token': token }, { session: 'short', csrf })).status).toBe(400);
    expect((await post({ origin, 'x-leetvibe-token': token }, { session: 'x'.repeat(20000), csrf })).status).toBe(413);
    const port = new URL(connect.url).port;
    const rebound = await fetch(`http://localhost:${port}/`).then((r) => r.status, () => 0);
    expect(rebound === 403 || rebound === 0).toBe(true);
    controller.abort();
  });

  it('accepts the extension once, with the right token', async () => {
    const { connect, token, post } = await start();
    const answer = await (await post({ origin, 'x-leetvibe-token': token })).json();
    expect(answer).toEqual({ ok: true, username: 'tester' });
    await expect(connect.done).resolves.toEqual({ session: { session, csrf }, user });
    expect((await post({ origin, 'x-leetvibe-token': token })).status).toBe(409);
  });

  it('keeps waiting when LeetCode says the session is not signed in', async () => {
    const { controller, token, post } = await start(async () => null);
    const answer = await (await post({ origin, 'x-leetvibe-token': token })).json();
    expect(answer.ok).toBe(false);
    controller.abort();
  });

  it('opens only its own local page and GitHub', async () => {
    const { canOpen } = await import('../src/lib/open.js');
    expect(canOpen('http://127.0.0.1:51234/')).toBe(true);
    expect(canOpen('https://github.com/login/device')).toBe(true);
    expect(canOpen('http://127.0.0.1:51234/&calc')).toBe(false);
    expect(canOpen('http://evil.example/')).toBe(false);
  });
});
