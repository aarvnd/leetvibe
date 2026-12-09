/** What was done about a rate limit. 'gave-up' = stop the job. */
export type Relief = 'waited' | 'gave-up';

/** Pauses before trying again, in seconds */
export const WAITS = [60, 120, 240];

export interface NetworkDeps {
  wait: (ms: number) => Promise<void>;
}

const real: NetworkDeps = {
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Makes the function a long job calls when LeetCode keeps answering 429.
 * It only ever backs off: 1, 2 and 4 minutes, then it gives up and the job stops.
 * It never changes the route (VPN, IP family) to get around the limit.
 */
export function createReliever(deps: NetworkDeps = real) {
  let waits = 0;
  return async (hooks: { onNote: (note: string) => void; isCancelled: () => boolean }): Promise<Relief> => {
    if (waits >= WAITS.length) return 'gave-up';
    for (let left = WAITS[waits++]!; left > 0 && !hooks.isCancelled(); left--) {
      if (left % 10 === 0) hooks.onNote(`rate limited · continues in ${left}s`);
      await deps.wait(1000);
    }
    return 'waited';
  };
}
