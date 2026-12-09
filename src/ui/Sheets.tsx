import { Box, Text } from 'ink';
import { useEffect, useMemo, useState } from 'react';
import { listProblems } from '../api/queries.js';
import { SHEET_PROBLEMS, SHEETS, type Sheet } from '../data/sheets.js';
import { useApp } from './context.js';
import { Bar, C, Keys, TitleBar } from './kit.js';
import { StatusLine } from './StatusLine.js';
import { errorMessage, Spinner, useKeys, useTermSize } from './util.js';

const LEVEL = { E: ['Easy', C.easy], M: ['Medium', C.medium], H: ['Hard', C.hard] } as const;

/** Where the user was, so coming back from a problem lands on the same row. */
const remembered = { sheet: 0, rows: new Map<string, number>() };

type Row = { kind: 'section'; name: string; done: number; count: number } | { kind: 'problem'; slug: string };

export function sheetSlugs(sheet: Sheet): string[] {
  return sheet.sections.flatMap((section) => section.slugs);
}

/** Section headers and problems as one list of screen rows. */
export function sheetRows(sheet: Sheet, solved: ReadonlySet<string>): Row[] {
  return sheet.sections.flatMap((section) => [
    {
      kind: 'section' as const,
      name: section.name,
      done: section.slugs.filter((slug) => solved.has(slug)).length,
      count: section.slugs.length,
    },
    ...section.slugs.map((slug) => ({ kind: 'problem' as const, slug })),
  ]);
}

export function Sheets({ id }: { id?: string }) {
  const { client, user, go, back } = useApp();
  const { cols, rows: termRows } = useTermSize();
  const height = Math.max(3, termRows - 7);

  const [solved, setSolved] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(Boolean(user));
  const [error, setError] = useState('');
  const [index, setIndex] = useState(remembered.sheet);
  const sheet = id ? SHEETS.find((entry) => entry.id === id) : undefined;
  const list = useMemo(() => (sheet ? sheetRows(sheet, solved) : []), [sheet, solved]);
  const firstProblem = list.findIndex((row) => row.kind === 'problem');
  const [cursor, setCursor] = useState(() => (sheet ? (remembered.rows.get(sheet.id) ?? -1) : -1));
  const at = cursor < 0 || cursor >= list.length ? firstProblem : cursor;

  // Which problems the account has solved: read once per visit.
  useEffect(() => {
    if (!user) return;
    let alive = true;
    (async () => {
      const found = new Set<string>();
      for (let skip = 0; ; skip += 100) {
        const page = await listProblems(client, { skip, limit: 100, filters: { status: 'AC' } });
        for (const problem of page.problems) found.add(problem.slug);
        if (page.problems.length === 0 || found.size >= page.total) break;
      }
      return found;
    })()
      .then((found) => alive && setSolved(found))
      .catch((cause) => alive && setError(errorMessage(cause)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [client, user]);

  const move = (step: number) => {
    let next = at;
    for (let remaining = Math.abs(step); remaining > 0; ) {
      const candidate = next + Math.sign(step);
      if (candidate < 0 || candidate >= list.length) break;
      next = candidate;
      if (list[next]!.kind === 'problem') remaining--;
    }
    if (list[next]?.kind !== 'problem') next = at;
    setCursor(next);
    if (sheet) remembered.rows.set(sheet.id, next);
  };

  useKeys((input, key) => {
    if (key.escape) return back();
    if (!sheet) {
      if (key.upArrow || input === 'k') setIndex((value) => (remembered.sheet = Math.max(0, value - 1)));
      else if (key.downArrow || input === 'j') {
        setIndex((value) => (remembered.sheet = Math.min(SHEETS.length - 1, value + 1)));
      } else if (key.return) go({ name: 'sheets', id: SHEETS[index]!.id });
      return;
    }
    if (key.upArrow || input === 'k') return move(-1);
    if (key.downArrow || input === 'j') return move(1);
    if (key.pageUp) return move(-height);
    if (key.pageDown || input === ' ') return move(height);
    if (input === 'n') {
      // Jump to the next problem that is not solved yet
      const next = list.findIndex((row, position) => position > at && row.kind === 'problem' && !solved.has(row.slug));
      if (next >= 0) {
        setCursor(next);
        remembered.rows.set(sheet.id, next);
      }
      return;
    }
    if (key.return) {
      const row = list[at];
      if (row?.kind === 'problem') go({ name: 'problem', slug: row.slug });
    }
  });

  const status = loading ? (
    <Spinner label="Checking what you have solved…" />
  ) : error ? (
    <Text color={C.bad}> {error}</Text>
  ) : !user ? (
    <Text color={C.muted}> Sign in (/login) to see your progress on each sheet.</Text>
  ) : (
    <Text> </Text>
  );

  if (!sheet) {
    const nameWidth = Math.max(...SHEETS.map((entry) => entry.name.length)) + 2;
    const barWidth = Math.max(8, Math.min(24, cols - nameWidth - 60));
    return (
      <Box flexDirection="column" width={cols}>
        <TitleBar section="Sheets" info={`${SHEETS.length} lists`} />
        <Text> </Text>
        <Box flexDirection="column" height={height + 1}>
          {SHEETS.map((entry, position) => {
            const slugs = sheetSlugs(entry);
            const done = slugs.filter((slug) => solved.has(slug)).length;
            const selected = position === index;
            return (
              <Text key={entry.id} wrap="truncate-end" backgroundColor={selected ? C.select : undefined}>
                <Text color={C.accent}>{selected ? ' ❯ ' : '   '}</Text>
                <Text color={selected ? C.accent : undefined} bold={selected}>
                  {entry.name.padEnd(nameWidth)}
                </Text>
                <Bar value={done} total={slugs.length} width={barWidth} color={C.ok} />
                <Text color={done > 0 ? C.ok : C.muted}> {String(done).padStart(3)}</Text>
                <Text color={C.muted}>/{String(slugs.length).padEnd(4)}</Text>
                <Text color={C.muted}>{entry.by} </Text>
              </Text>
            );
          })}
        </Box>
        {status}
        <Keys
          items={[
            ['↑↓', 'move'],
            ['enter', 'open'],
            ['esc', 'back'],
          ]}
        />
        <StatusLine />
      </Box>
    );
  }

  const all = sheetSlugs(sheet);
  const done = all.filter((slug) => solved.has(slug)).length;
  const start = Math.max(0, Math.min(at - Math.floor(height / 2), list.length - height));
  const titleWidth = Math.max(10, Math.min(72, cols - 26));
  const missing = sheet.total - all.length;
  return (
    <Box flexDirection="column" width={cols}>
      <TitleBar section={sheet.name} info={`${done} of ${all.length} solved`} />
      <Text color={C.muted} wrap="truncate-end">
        {' '}
        by {sheet.by}
        {sheet.url ? ` · ${sheet.url}` : ''}
        {missing > 0 ? ` · ${missing} more in the original sheet are not on LeetCode` : ''}
      </Text>
      <Box flexDirection="column" height={height}>
        {list.slice(start, start + height).map((row, offset) => {
          const position = start + offset;
          if (row.kind === 'section') {
            return (
              <Text key={`section-${position}`} wrap="truncate-end">
                {' '}
                <Text color={C.accent} bold>
                  {row.name}
                </Text>
                <Text color={row.done === row.count ? C.ok : C.faint}>
                  {'  '}
                  {row.done}/{row.count}
                </Text>
              </Text>
            );
          }
          const [number, title, level, paid] = SHEET_PROBLEMS[row.slug] ?? ['', row.slug, 'M', 0];
          const selected = position === at;
          const isSolved = solved.has(row.slug);
          const shown = title.length > titleWidth ? title.slice(0, titleWidth - 1) + '…' : title.padEnd(titleWidth);
          return (
            <Text key={`${row.slug}-${position}`} wrap="truncate-end" backgroundColor={selected ? C.select : undefined}>
              <Text color={C.accent}>{selected ? ' ❯ ' : '   '}</Text>
              <Text color={C.ok}>{isSolved ? '✔' : ' '} </Text>
              <Text color={C.muted}>{number.padStart(4)}  </Text>
              <Text color={selected ? C.accent : isSolved ? C.muted : undefined} bold={selected}>
                {shown}
              </Text>
              <Text color={LEVEL[level][1]}> {LEVEL[level][0].padEnd(7)}</Text>
              <Text color={C.accent}>{paid ? '★ ' : '  '}</Text>
            </Text>
          );
        })}
      </Box>
      {status}
      <Keys
        items={[
          ['↑↓', 'move'],
          ['enter', 'open'],
          ['n', 'next unsolved'],
          ['esc', 'back'],
        ]}
      />
      <StatusLine />
    </Box>
  );
}
