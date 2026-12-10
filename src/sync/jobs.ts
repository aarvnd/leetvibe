import { useSyncExternalStore } from 'react';
import type { Client } from '../api/client.js';
import type { ProblemSummary } from '../api/queries.js';
import type { GitHubConfig } from '../lib/config.js';
import { createReliever } from '../lib/network.js';
import { clean } from '../lib/text.js';
import { runBackfill, type BackfillResult } from './backfill.js';
import { openBackend, syncItem, type Backend } from './index.js';
import type { SyncItem } from './layout.js';

export interface JobsState {
  /** Pushes that have not finished yet */
  pushes: number;
  /** Outcome of the latest push or backfill; `fresh` for a few seconds after it happened */
  last: { text: string; bad?: boolean; fresh: boolean } | null;
  /** `note` says what is being done about a rate limit, '' when nothing */
  backfill: { total: number; done: number; current: string; stopping: boolean; note: string } | null;
  backfillResult: BackfillResult | null;
}

const message = (error: unknown) => clean(error instanceof Error ? error.message : String(error));

/** One operation at a time: two commits built on the same tip would lose one of them. */
function serialized(backend: Backend): Backend {
  let chain: Promise<unknown> = Promise.resolve();
  const queued = <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };
  return {
    listDirs: () => queued(() => backend.listDirs()),
    commit: (files, text, when) => queued(() => backend.commit(files, text, when)),
    flush: () => queued(() => backend.flush()),
  };
}

/**
 * GitHub work that runs behind the screens. It lives outside React, so leaving a screen
 * does not stop a push or a backfill; screens only read the state.
 */
export function createJobs(
  open: (config: GitHubConfig) => Backend = openBackend,
  backfill: typeof runBackfill = runBackfill,
  reliever: typeof createReliever = createReliever,
) {
  let state: JobsState = { pushes: 0, last: null, backfill: null, backfillResult: null };
  const listeners = new Set<() => void>();
  const backends = new Map<string, Backend>();
  const running = new Set<Promise<void>>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (patch: Partial<JobsState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const report = (text: string, bad = false) => {
    set({ last: { text, bad, fresh: true } });
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.last) set({ last: { ...state.last, fresh: false } });
    }, 6000);
    timer.unref?.();
  };

  const track = (work: Promise<void>) => {
    running.add(work);
    void work.finally(() => running.delete(work));
  };

  /** The same backend for the whole session, so it keeps what it knows about the repo. */
  const backendFor = (config: GitHubConfig): Backend => {
    const key = `${config.mode}:${config.repo}:${config.branch}`;
    let backend = backends.get(key);
    if (!backend) {
      backend = serialized(open(config));
      backends.set(key, backend);
    }
    return backend;
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    backendFor,

    /** Read the repo ahead of time, so the push after "Accepted" has less to do. */
    warm(config: GitHubConfig): void {
      try {
        void backendFor(config)
          .listDirs()
          .catch(() => undefined);
      } catch {
        // e.g. the token is gone; the push itself will say so
      }
    },

    /** Returns at once. `makeItem` may return null: nothing to push. */
    enqueuePush(config: GitHubConfig, makeItem: () => Promise<SyncItem | null> | SyncItem | null): void {
      set({ pushes: state.pushes + 1 });
      track(
        (async () => {
          try {
            const backend = backendFor(config);
            const item = await makeItem();
            if (!item) {
              report('No accepted submission for this problem yet, so nothing was pushed.', true);
            } else {
              const outcome = await syncItem(backend, item);
              report(outcome === 'pushed' ? `Pushed ${item.title} to GitHub` : `${item.title} is already on GitHub`);
            }
          } catch (error) {
            report(`GitHub push failed: ${message(error)}`, true);
          } finally {
            set({ pushes: state.pushes - 1 });
          }
        })(),
      );
    },

    startBackfill(
      client: Client,
      config: GitHubConfig,
      todo: ProblemSummary[],
    ): void {
      if (state.backfill) return;
      set({
        backfill: { total: todo.length, done: 0, current: '', stopping: false, note: '' },
        backfillResult: null,
      });
      const relieve = reliever();
      const isCancelled = () => state.backfill?.stopping ?? true;
      const note = (text: string) => state.backfill && set({ backfill: { ...state.backfill, note: text } });
      track(
        (async () => {
          try {
            const result = await backfill(client, backendFor(config), todo, {
              // The note stays until a problem gets through again.
              onProgress: (done, current) =>
                state.backfill &&
                set({
                  backfill: { ...state.backfill, done, current, note: done > state.backfill.done ? '' : state.backfill.note },
                }),
              isCancelled,
              relieve: () => relieve({ onNote: note, isCancelled }),
            });
            set({ backfill: null, backfillResult: result });
            report(
              `Backfill ${result.stopped ? 'stopped' : 'finished'}: ${result.pushed} pushed` +
                (result.failed.length > 0 ? `, ${result.failed.length} failed` : ''),
              result.failed.length > 0,
            );
          } catch (error) {
            set({ backfill: null });
            report(`Backfill failed: ${message(error)}`, true);
          }
        })(),
      );
    },

    stopBackfill(): void {
      if (state.backfill) set({ backfill: { ...state.backfill, stopping: true } });
    },

    clearBackfillResult(): void {
      if (state.backfillResult) set({ backfillResult: null });
    },

    busy: () => running.size > 0,

    /** Wait for running work, but never longer than `ms`. */
    async settle(ms: number): Promise<void> {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...running]),
        new Promise((resolve) => {
          timeout = setTimeout(resolve, ms);
        }),
      ]);
      clearTimeout(timeout);
    },

    /** Forget the open repos (after connecting another repo, signing in again or disconnecting). */
    reset(): void {
      if (state.backfill) set({ backfill: { ...state.backfill, stopping: true } });
      backends.clear();
    },
  };
}

export const jobs = createJobs();

export function useSyncJobs(): JobsState {
  return useSyncExternalStore(jobs.subscribe, jobs.getState);
}
