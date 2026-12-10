import { Box, Text } from 'ink';
import type { SubmissionSummary } from '../api/queries.js';
import { languageName } from '../lib/workspace.js';
import { C } from './kit.js';

/** Local date and time of a submission, e.g. "6 Oct 2026, 12:47 pm". */
export function submittedAt(timestamp: number | null): string {
  if (timestamp == null) return '';
  return new Date(timestamp * 1000).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Shorter form for the list: "6 Oct 2026 12:47". */
function shortDate(timestamp: number | null): string {
  if (timestamp == null) return '';
  const at = new Date(timestamp * 1000);
  const day = at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${time}`;
}

const SHORT: Record<string, string> = {
  'Time Limit Exceeded': 'Time Limit',
  'Memory Limit Exceeded': 'Memory Limit',
  'Output Limit Exceeded': 'Output Limit',
  'Runtime Error': 'Runtime Error',
  'Compile Error': 'Compile Error',
};

/** First visible row so that `pick` stays in a window of `height` rows. */
export function historyTop(pick: number, count: number, height: number): number {
  if (count <= height) return 0;
  return Math.max(0, Math.min(count - height, pick - Math.floor(height / 2)));
}

/** The signed-in user's submissions for the open problem, newest first. */
export function HistoryPane({
  list,
  error,
  signedIn,
  pick,
  height,
}: {
  /** undefined while loading */
  list: SubmissionSummary[] | undefined;
  error: string;
  signedIn: boolean;
  pick: number;
  height: number;
}) {
  if (!signedIn) return <Text color={C.medium}>Sign in to see your submissions: go back and type /login</Text>;
  if (error) return <Text color={C.bad}>{error}</Text>;
  if (!list) return <Text color={C.muted}>Loading your submissions…</Text>;
  if (list.length === 0) return <Text color={C.muted}>No submissions yet for this problem.</Text>;
  const rows = height - 1;
  const top = historyTop(pick, list.length, rows);
  return (
    <Box flexDirection="column" height={height}>
      <Text color={C.faint} wrap="truncate-end">
        {list.length === 20 ? 'Your latest 20 submissions' : `${list.length} submission${list.length === 1 ? '' : 's'}`}
        {' · enter shows the code'}
      </Text>
      {list.slice(top, top + rows).map((item, index) => {
        const row = top + index;
        const ok = item.status === 'Accepted';
        const chosen = row === pick;
        return (
          <Text key={item.id} wrap="truncate-end" inverse={chosen}>
            <Text color={ok ? C.ok : C.bad}>{(ok ? '✔ ' : '✘ ') + (SHORT[item.status] ?? (item.status || 'Unknown')).padEnd(14)}</Text>
            <Text color={C.faint}>{shortDate(item.timestamp).padEnd(19)}</Text>
            <Text>{languageName(item.lang).padEnd(11)}</Text>
            <Text color={C.muted}>{(item.runtime || '').padEnd(8)}</Text>
            <Text color={C.muted}>{item.memory || ''}</Text>
          </Text>
        );
      })}
    </Box>
  );
}
