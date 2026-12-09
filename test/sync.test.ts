import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeetCodeError, type Client } from '../src/api/client.js';
import type { ProblemSummary } from '../src/api/queries.js';
import type { GitHubConfig } from '../src/lib/config.js';
import { createReliever, type NetworkDeps } from '../src/lib/network.js';
import { ApiBackend } from '../src/sync/api.js';
import { runBackfill } from '../src/sync/backfill.js';
import { GitBackend } from '../src/sync/git.js';
import { toItem, type Backend } from '../src/sync/index.js';
import { createJobs } from '../src/sync/jobs.js';
import type { RepoFile, SyncItem } from '../src/sync/layout.js';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const client = {} as Client;
const config: GitHubConfig = { repo: 'me/dsa', branch: 'main', mode: 'token', auto: true };

function item(slug: string): SyncItem {
  return {
    id: '1',
    slug,
    title: slug,
    difficulty: 'Easy',
    content: '<p>x</p>',
    lang: 'java',
    code: `// ${slug}`,
    runtime: '1 ms',
    memory: '1 MB',
    runtimePercentile: null,
    memoryPercentile: null,
  };
}

const problems = (count: number): ProblemSummary[] =>
  Array.from({ length: count }, (_, index) => ({ id: String(index + 1), slug: `p${index + 1}`, title: `P${index + 1}` }) as ProblemSummary);

/** Records what was asked of it; every call takes a moment, like the network. */
function fakeBackend(log: string[] = []): Backend & { log: string[]; dirs: string[] } {
  const dirs: string[] = [];
  return {
    log,
    dirs,
    async listDirs() {
      await tick(1);
      return [...dirs];
    },
    async commit(files: RepoFile[]) {
      const name = files[0]!.path.split('/')[0]!;
      log.push(`commit:start ${name}`);
      await tick(5);
      log.push(`commit:end ${name}`);
      if (dirs.includes(name)) return false;
      dirs.push(name);
      return true;
    },
    async flush() {
      log.push('flush');
      await tick(1);
    },
  };
}

describe('background sync jobs', () => {
  it('returns at once and never overlaps two commits', async () => {
    const backend = fakeBackend();
    const jobs = createJobs(() => backend);
    jobs.enqueuePush(config, () => item('a'));
    jobs.enqueuePush(config, async () => item('b'));
    expect(jobs.getState().pushes).toBe(2);
    expect(backend.log).toEqual([]);
    await jobs.settle(2000);
    expect(jobs.getState().pushes).toBe(0);
    expect(jobs.busy()).toBe(false);
    const commits = backend.log.filter((line) => line.startsWith('commit'));
    for (let index = 0; index < commits.length; index += 2) {
      expect(commits[index]!.replace('start', 'end')).toBe(commits[index + 1]);
    }
    expect(backend.dirs.sort()).toEqual(['1-a', '1-b']);
    expect(jobs.getState().last).toMatchObject({ bad: false, fresh: true });
  });

  it('opens the repo once and reports failures', async () => {
    let opened = 0;
    const backend = fakeBackend();
    const jobs = createJobs(() => {
      opened++;
      return backend;
    });
    jobs.warm(config);
    jobs.enqueuePush(config, () => item('a'));
    jobs.enqueuePush(config, () => null);
    await jobs.settle(2000);
    expect(opened).toBe(1);
    jobs.enqueuePush(config, () => {
      throw new Error('boom');
    });
    await jobs.settle(2000);
    expect(jobs.getState().last).toMatchObject({ text: 'GitHub push failed: boom', bad: true });
  });

  it('runs a backfill behind the screens and can be stopped', async () => {
    const backend = fakeBackend();
    const jobs = createJobs(
      () => backend,
      (api, target, todo, options) =>
        runBackfill(api, target, todo, {
          ...options,
          fetch: async (_client, slug) => {
            await tick(2);
            return item(slug);
          },
        }),
    );
    const seen = new Set<number>();
    jobs.subscribe(() => {
      const running = jobs.getState().backfill;
      if (!running) return;
      seen.add(running.done);
      if (running.done >= 12 && !running.stopping) jobs.stopBackfill();
    });
    jobs.startBackfill(client, config, problems(40));
    expect(jobs.getState().backfill).toMatchObject({ total: 40, done: 0 });
    expect(jobs.busy()).toBe(true);
    await jobs.settle(5000);
    const state = jobs.getState();
    expect(state.backfill).toBeNull();
    expect(state.backfillResult).toMatchObject({ stopped: true, failed: [] });
    expect(state.backfillResult!.pushed).toBeGreaterThanOrEqual(12);
    expect(state.backfillResult!.pushed).toBeLessThan(40);
    expect(seen.size).toBeGreaterThan(3);
    // Everything committed was also pushed.
    expect(backend.log.at(-1)).toBe('flush');
    expect(state.last!.text).toContain('Backfill stopped');
  });
});

describe('backfill pacing', () => {
  it('names the folder after the problem, not the submission', () => {
    const problem = { id: '9', slug: 'palindrome-number', title: 'Palindrome Number', difficulty: 'Easy' as const, content: '' };
    const submission = { ...item('x'), id: '1919379525' };
    expect(toItem(problem, submission).id).toBe('9');
  });

  it('reads at most three problems at once and pushes in batches', async () => {
    const backend = fakeBackend();
    let open = 0;
    let most = 0;
    const result = await runBackfill(client, backend, problems(23), {
      onProgress: () => undefined,
      isCancelled: () => false,
      fetch: async (_client, slug) => {
        most = Math.max(most, ++open);
        await tick(3);
        open--;
        return slug === 'p7' ? null : item(slug);
      },
    });
    expect(most).toBe(3);
    expect(result).toMatchObject({ pushed: 22, stopped: false });
    expect(result.failed).toEqual([{ title: 'P7', error: 'no accepted submission found' }]);
    // 22 commits: after 10, after 20, and the rest at the end
    expect(backend.log.filter((line) => line === 'flush')).toHaveLength(3);
  });

  it('slows to one at a time when rate limited, and loses nothing', async () => {
    const backend = fakeBackend();
    const waits: number[] = [];
    let calls = 0;
    let open = 0;
    let mostAfter = 0;
    let limited = false;
    const result = await runBackfill(client, backend, problems(9), {
      onProgress: () => undefined,
      isCancelled: () => false,
      wait: async (ms) => void waits.push(ms),
      fetch: async (_client, slug) => {
        open++;
        if (limited) mostAfter = Math.max(mostAfter, open);
        await tick(2);
        open--;
        if (++calls === 4) {
          limited = true;
          throw new LeetCodeError('rate limited', 429);
        }
        return item(slug);
      },
    });
    expect(result).toMatchObject({ pushed: 9, failed: [], stopped: false });
    expect(waits.length).toBeGreaterThan(0);
    expect(waits.every((ms) => ms === 2000)).toBe(true);
    expect(mostAfter).toBeLessThanOrEqual(3);
  });

  it('stops when still rate limited one at a time', async () => {
    const backend = fakeBackend();
    const result = await runBackfill(client, backend, problems(9), {
      onProgress: () => undefined,
      isCancelled: () => false,
      wait: async () => undefined,
      fetch: async () => {
        throw new LeetCodeError('rate limited', 429);
      },
    });
    expect(result.stopped).toBe(true);
    expect(result.pushed).toBe(0);
  });
});

describe('token backend', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A tiny GitHub: one branch, commits and trees as counters. */
  function github() {
    const calls: string[] = [];
    let branch = 'c0';
    let made = 0;
    let rejectNext = false;
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string }) => {
      const route = url.replace('https://api.github.com/repos/me/dsa', '');
      calls.push(`${init.method} ${route.replace(/[0-9a-z]+$/, (id) => (route.includes('/git/trees/') ? ':sha' : id))}`);
      const reply = (status: number, body: unknown) => ({
        ok: status < 300,
        status,
        text: async () => JSON.stringify(body),
      });
      const body = init.body ? JSON.parse(init.body) : {};
      if (init.method === 'GET' && route === '/git/ref/heads/main') return reply(200, { object: { sha: branch } });
      if (init.method === 'GET' && route.startsWith('/git/trees/')) {
        return reply(200, { sha: `t-${route.split('/').pop()}`, tree: [{ path: '1-two-sum', type: 'tree' }, { path: 'README.md', type: 'blob' }] });
      }
      if (init.method === 'POST' && route === '/git/trees') return reply(201, { sha: `t${++made}` });
      if (init.method === 'POST' && route === '/git/commits') return reply(201, { sha: `c${made}:${body.parents[0]}` });
      if (init.method === 'PATCH' && route === '/git/refs/heads/main') {
        if (rejectNext) {
          rejectNext = false;
          branch = 'other';
          return reply(422, { message: 'Update is not a fast forward' });
        }
        branch = body.sha;
        return reply(200, {});
      }
      return reply(500, {});
    });
    return {
      calls,
      branch: () => branch,
      rejectNext: () => (rejectNext = true),
    };
  }

  const files = (name: string): RepoFile[] => [{ path: `${name}/a.java`, content: name }];

  it('needs three requests for a push once the repo is known', async () => {
    const hub = github();
    const backend = new ApiBackend('token', 'me', 'dsa', 'main');
    expect(await backend.listDirs()).toEqual(['1-two-sum']);
    expect(hub.calls).toHaveLength(2);
    hub.calls.length = 0;
    expect(await backend.listDirs()).toEqual(['1-two-sum']);
    expect(await backend.commit(files('2-x'), 'm')).toBe(true);
    await backend.flush();
    expect(hub.calls).toEqual(['POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
    expect(await backend.listDirs()).toEqual(['1-two-sum', '2-x']);
    expect(hub.branch()).toBe('c1:c0');
  });

  it('moves the branch once for many commits, each on top of the last', async () => {
    const hub = github();
    const backend = new ApiBackend('token', 'me', 'dsa', 'main');
    await backend.listDirs();
    hub.calls.length = 0;
    for (let index = 0; index < 10; index++) await backend.commit(files(`n${index}`), 'm');
    await backend.flush();
    await backend.flush();
    expect(hub.calls).toHaveLength(21);
    expect(hub.calls.filter((call) => call.startsWith('PATCH'))).toHaveLength(1);
    expect(hub.branch().split(':')).toHaveLength(11);
  });

  it('redoes its commits on the new tip when someone else pushed first', async () => {
    const hub = github();
    const backend = new ApiBackend('token', 'me', 'dsa', 'main');
    await backend.commit(files('a'), 'one');
    await backend.commit(files('b'), 'two');
    hub.rejectNext();
    await backend.flush();
    // Both commits now sit on the other person's commit.
    expect(hub.branch()).toMatch(/^c\d+:c\d+:other$/);
  });
});

describe('git backend', () => {
  const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();

  it('pushes without pulling first, and recovers when the remote moved', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leetvibe-git-'));
    try {
      const remote = path.join(root, 'remote.git');
      const mine = path.join(root, 'mine');
      const theirs = path.join(root, 'theirs');
      sh(root, 'init', '--quiet', '--bare', '-b', 'main', remote);
      for (const dir of [mine, theirs]) {
        sh(root, 'clone', '--quiet', remote, dir);
        sh(dir, 'config', 'user.name', 'Test');
        sh(dir, 'config', 'user.email', 'test@example.com');
      }
      fs.writeFileSync(path.join(theirs, 'README.md'), 'hi\n');
      sh(theirs, 'add', '.');
      sh(theirs, 'commit', '--quiet', '-m', 'first');
      sh(theirs, 'push', '--quiet', 'origin', 'HEAD:main');

      const backend = new GitBackend(mine, 'main');
      expect(await backend.commit([{ path: '1-a/a.java', content: 'a\n' }], 'one')).toBe(true);
      await backend.flush();

      // Someone else pushes after this session's only pull.
      sh(theirs, 'pull', '--quiet', '--rebase', 'origin', 'main');
      fs.writeFileSync(path.join(theirs, 'other.txt'), 'x\n');
      sh(theirs, 'add', '.');
      sh(theirs, 'commit', '--quiet', '-m', 'theirs');
      sh(theirs, 'push', '--quiet', 'origin', 'HEAD:main');

      expect(await backend.commit([{ path: '2-b/b.java', content: 'b\n' }], 'two')).toBe(true);
      await backend.flush();
      expect(sh(remote, 'log', '--format=%s', 'main').split('\n')).toEqual(['two', 'theirs', 'one', 'first']);
      expect(await backend.listDirs()).toEqual(['1-a', '2-b']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('rate limit relief', () => {
  function deps(over: Partial<NetworkDeps> & { warp?: 'off' | 'on' | 'stuck' } = {}) {
    const log: string[] = [];
    let status = over.warp === 'on' ? 'Status update: Connected' : 'Status update: Disconnected';
    let order = 'verbatim';
    const made: NetworkDeps = {
      findWarp: () => (over.warp ? '/bin/warp-cli' : null),
      run: async (_command, args) => {
        log.push(`warp ${args.join(' ')}`);
        if (args[0] === 'connect' && over.warp === 'off') status = 'Status update: Connected';
        if (args[0] === 'connect' && over.warp === 'stuck') status = 'Status update: Connecting';
        return status;
      },
      onExit: () => void log.push('restore registered'),
      families: async () => new Set([4]),
      getOrder: () => order,
      setOrder: (next) => {
        order = next;
        log.push(`order ${next}`);
      },
      wait: async (ms) => void log.push(`wait ${ms}`),
      ...over,
    };
    return { made, log };
  }
  const hooks = (notes: string[] = []) => ({ onNote: (note: string) => void notes.push(note), isCancelled: () => false });

  it('turns WARP on when it is installed and off, and remembers to turn it off again', async () => {
    const { made, log } = deps({ warp: 'off' });
    const notes: string[] = [];
    const relieve = createReliever({}, made);
    expect(await relieve(hooks(notes))).toBe('warp');
    expect(log).toEqual(['warp status', 'warp connect', 'wait 1000', 'warp status', 'restore registered']);
    expect(notes).toEqual(['rate limited · WARP turned on']);
    // Next time it does not touch WARP again; with one IP family it waits.
    expect(await relieve(hooks())).toBe('waited');
    expect(log.filter((line) => line.startsWith('warp'))).toHaveLength(3);
  });

  it('leaves WARP alone when it is already on, will not connect, or is switched off in the config', async () => {
    const on = deps({ warp: 'on' });
    expect(await createReliever({}, on.made)(hooks())).toBe('waited');
    expect(on.log).not.toContain('warp connect');
    expect(on.log).not.toContain('restore registered');

    const stuck = deps({ warp: 'stuck' });
    expect(await createReliever({}, stuck.made)(hooks())).toBe('waited');
    expect(stuck.log).not.toContain('restore registered');

    const refused = deps({ warp: 'off' });
    expect(await createReliever({ warp: false }, refused.made)(hooks())).toBe('waited');
    expect(refused.log.some((line) => line.startsWith('warp'))).toBe(false);
  });

  it('switches the IP family when the network has both, without WARP', async () => {
    const { made, log } = deps({ families: async () => new Set([4, 6]) });
    const relieve = createReliever({}, made);
    expect(await relieve(hooks())).toBe('family');
    expect(log).toEqual(['order ipv4first']);
    expect(await relieve(hooks())).toBe('waited');
    expect(log.filter((line) => line.startsWith('order'))).toHaveLength(1);
  });

  it('waits one, two and four minutes, then gives up; stopping cuts a wait short', async () => {
    const { made, log } = deps();
    const relieve = createReliever({}, made);
    const notes: string[] = [];
    expect(await relieve(hooks(notes))).toBe('waited');
    expect(log).toHaveLength(60);
    expect(notes[0]).toBe('rate limited · continues in 60s');
    expect(await relieve(hooks())).toBe('waited');
    expect(await relieve(hooks())).toBe('waited');
    expect(log).toHaveLength(60 + 120 + 240);
    expect(await relieve(hooks())).toBe('gave-up');

    const other = deps();
    let ticks = 0;
    await createReliever({}, other.made)({ onNote: () => undefined, isCancelled: () => ++ticks > 3 });
    expect(other.log).toHaveLength(3);
  });

  it('a backfill carries on after relief and loses nothing', async () => {
    const backend = fakeBackend();
    let calls = 0;
    let relieved = 0;
    const result = await runBackfill(client, backend, problems(8), {
      onProgress: () => undefined,
      isCancelled: () => false,
      wait: async () => undefined,
      relieve: async () => (++relieved, 'waited'),
      fetch: async (_client, slug) => {
        calls++;
        // Rate limited from the 3rd call until relief has happened twice.
        if (calls >= 3 && relieved < 2) throw new LeetCodeError('rate limited', 429);
        return item(slug);
      },
    });
    expect(relieved).toBe(2);
    expect(result).toMatchObject({ pushed: 8, failed: [], stopped: false });
  });

  it('a backfill stops when relief gives up', async () => {
    const result = await runBackfill(client, fakeBackend(), problems(5), {
      onProgress: () => undefined,
      isCancelled: () => false,
      wait: async () => undefined,
      relieve: async () => 'gave-up',
      fetch: async () => {
        throw new LeetCodeError('rate limited', 429);
      },
    });
    expect(result.stopped).toBe(true);
    expect(result.failed).toHaveLength(1);
  });
});
