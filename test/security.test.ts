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
    expect(await detectAi({ baseUrl: 'https://api.example.com/v1', model: '' })).toBeNull();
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
    expect(decide({ latest: null, current: '0.1.0', enabled: true, global: true })).toEqual({ kind: 'none' });
    expect(decide({ latest: '0.1.0', current: '0.1.0', enabled: true, global: true })).toEqual({ kind: 'none' });
  });
});

describe('browser window sign-in', () => {
  it('finds browsers in the usual places on each system', async () => {
    const { browserCandidates } = await import('../src/auth/browserLogin.js');
    const windows = browserCandidates('win32', { PROGRAMFILES: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'C:\\Users\\a');
    expect(windows.map((entry) => entry.name)).toEqual(['Chrome', 'Edge', 'Brave', 'Chromium']);
    expect(windows[1]!.paths).toContain('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe');
    expect(windows[0]!.paths).toContain('C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe');
    const mac = browserCandidates('darwin', {}, '/Users/a');
    expect(mac[0]!.paths[0]).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    expect(mac.map((entry) => entry.name)).toContain('Dia');
    const linux = browserCandidates('linux', { PATH: '/usr/bin:/snap/bin' }, '/home/a');
    expect(linux[3]!.paths).toContain('/snap/bin/chromium');
    expect(browserCandidates('linux', {}, '/home/a').every((entry) => entry.paths.length === 0)).toBe(true);
  });

  it('takes the session only from leetcode.com cookies, and only when both are there', async () => {
    const { pickSession } = await import('../src/auth/browserLogin.js');
    const both = [
      { name: 'LEETCODE_SESSION', value: 'abc', domain: '.leetcode.com' },
      { name: 'csrftoken', value: 'xyz', domain: 'leetcode.com' },
    ];
    expect(pickSession(both)).toEqual({ session: 'abc', csrf: 'xyz' });
    expect(pickSession([both[1]!])).toBeNull();
    expect(pickSession([{ ...both[0]!, value: '' }, both[1]!])).toBeNull();
    // a look-alike site must never supply the session
    expect(pickSession([{ ...both[0]!, domain: 'evil-leetcode.com' }, { ...both[1]!, domain: 'notleetcode.com' }])).toBeNull();
  });

  it('splits the debugging pipe into whole messages', async () => {
    const { splitFrames } = await import('../src/auth/browserLogin.js');
    const first = splitFrames(Buffer.from('{"id":1}\0{"id":2}\0{"id'));
    expect(first.frames).toEqual(['{"id":1}', '{"id":2}']);
    expect(first.rest.toString()).toBe('{"id');
    expect(splitFrames(Buffer.concat([first.rest, Buffer.from('":3}\0')])).frames).toEqual(['{"id":3}']);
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
