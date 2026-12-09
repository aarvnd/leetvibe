import { LeetCodeError, type Client } from '../api/client.js';
import { listProblems, type ProblemSummary } from '../api/queries.js';
import { fetchItem, syncItem, type Backend } from './index.js';
import { folderFor, type SyncItem } from './layout.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How many problems are read from LeetCode at the same time */
const PARALLEL = 3;
/** The branch moves once per this many commits */
const BATCH = 10;

export interface BackfillPlan {
  todo: ProblemSummary[];
  /** Solved problems that already have a folder in the repo */
  present: number;
}

/** Solved problems that are not in the repo yet. */
export async function planBackfill(client: Client, backend: Backend): Promise<BackfillPlan> {
  const existing = new Set(await backend.listDirs());
  const solved: ProblemSummary[] = [];
  for (let skip = 0; ; skip += 100) {
    const page = await listProblems(client, { skip, limit: 100, filters: { status: 'AC' } });
    solved.push(...page.problems);
    if (page.problems.length === 0 || solved.length >= page.total) break;
    await sleep(200);
  }
  const names = [...existing];
  const todo = solved.filter((problem) => !existing.has(folderFor(problem, names)));
  return { todo, present: solved.length - todo.length };
}

export interface BackfillResult {
  pushed: number;
  failed: Array<{ title: string; error: string }>;
  stopped: boolean;
}

export interface BackfillOptions {
  /** done = problems finished so far, current = the one most recently started */
  onProgress: (done: number, current: string) => void;
  isCancelled: () => boolean;
  /** Replaceable in tests */
  fetch?: (client: Client, slug: string) => Promise<SyncItem | null>;
  wait?: (ms: number) => Promise<void>;
  /**
   * Called when LeetCode still rate limits one request at a time. It tries another route or
   * waits (see lib/network.ts); 'gave-up' ends the backfill. Without it the backfill ends at once.
   */
  relieve?: () => Promise<string>;
}

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Copy old accepted solutions into the repo. A few problems are read from LeetCode at once;
 * if LeetCode starts rate limiting, it drops to one at a time with a pause; if that is still
 * too fast it asks `relieve` for another route or a longer wait, and stops when that gives up. Safe to stop and run again: finished problems have a folder and are skipped.
 */
export async function runBackfill(
  client: Client,
  backend: Backend,
  todo: ProblemSummary[],
  options: BackfillOptions,
): Promise<BackfillResult> {
  const fetch = options.fetch ?? fetchItem;
  const wait = options.wait ?? sleep;
  const result: BackfillResult = { pushed: 0, failed: [], stopped: false };
  const queue = [...todo];
  let done = 0;
  let unpushed = 0;
  let slow = false;
  let active = PARALLEL;

  // Commits go in one at a time, whatever order the reads finish in.
  let chain: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };

  const write = async (item: SyncItem) => {
    if (result.stopped) return;
    if ((await syncItem(backend, item, { push: false })) !== 'pushed') return;
    result.pushed++;
    if (++unpushed >= BATCH) {
      unpushed = 0;
      await backend.flush();
    }
  };

  const worker = async () => {
    // The count drops in the same step as the decision to leave, so two workers cannot both leave last.
    try {
      for (;;) {
        // Once rate limited, only one worker keeps going.
        if (slow && active > 1) return;
        if (result.stopped) return;
        const problem = queue.shift();
        if (!problem) return;
        if (options.isCancelled()) {
          result.stopped = true;
          return;
        }
        options.onProgress(done, problem.title);
        const wasSlow = slow;
        let item: SyncItem | null;
        try {
          item = await fetch(client, problem.slug);
        } catch (error) {
          if (error instanceof LeetCodeError && error.status === 429) {
            if (wasSlow) {
              // Still rate limited one at a time: find another way, or stop instead of hammering LeetCode.
              const outcome = options.relieve ? await options.relieve() : 'gave-up';
              if (outcome !== 'gave-up') {
                queue.unshift(problem);
                continue;
              }
              result.failed.push({ title: problem.title, error: text(error) });
              result.stopped = true;
              return;
            }
            slow = true;
            queue.unshift(problem);
            await wait(2000);
            continue;
          }
          result.failed.push({ title: problem.title, error: text(error) });
          done++;
          continue;
        }
        if (!item) {
          result.failed.push({ title: problem.title, error: 'no accepted submission found' });
        } else {
          try {
            await inOrder(() => write(item));
          } catch (error) {
            // A GitHub failure is not about this one problem, so the rest would fail the same way.
            result.failed.push({ title: problem.title, error: text(error) });
            result.stopped = true;
            return;
          }
        }
        done++;
        if (slow) await wait(2000);
      }
    } finally {
      active--;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  await chain;
  try {
    await backend.flush();
  } catch (error) {
    result.failed.push({ title: 'Push to GitHub', error: text(error) });
  }
  options.onProgress(done, '');
  return result;
}
