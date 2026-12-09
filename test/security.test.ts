import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { detectAi, isLoopback, serverPlace } from '../src/ai/local.js';
import { renderProblem } from '../src/lib/render.js';
import { assertProblemRef, clean, cleanDeep, insideRoot } from '../src/lib/text.js';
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
