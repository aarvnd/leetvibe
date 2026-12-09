import { Box, Text } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { listProblems, type ListFilters, type ProblemSummary } from '../api/queries.js';
import { useApp } from './context.js';
import { C, difficultyColor, Keys, TitleBar } from './kit.js';
import { StatusLine } from './StatusLine.js';
import { applyKey, Cursor, errorMessage, Spinner, useKeys, useTermSize } from './util.js';

const PAGE = 50;
const DIFFICULTIES = [undefined, 'EASY', 'MEDIUM', 'HARD'] as const;
const STATUSES = [undefined, 'NOT_STARTED', 'TRIED', 'AC'] as const;
const STATUS_LABEL = { NOT_STARTED: 'Todo', TRIED: 'Attempted', AC: 'Solved' } as const;
const DIFFICULTY_COLOR = { EASY: C.easy, MEDIUM: C.medium, HARD: C.hard } as const;

function Chip({ name, value, color }: { name: string; value: string; color?: string }) {
  return (
    <Text>
      <Text color={C.muted}>{name} </Text>
      <Text color={color ?? C.faint} bold={Boolean(color)}>
        {value}
      </Text>
      {'   '}
    </Text>
  );
}

export function ProblemList({ search }: { search?: string }) {
  const { client, go, back } = useApp();
  const { cols, rows } = useTermSize();
  const height = Math.max(3, rows - 8);

  const [filters, setFilters] = useState<ListFilters>({ search });
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState(search ?? '');
  const request = useRef(0);

  const load = (skip: number, active: ListFilters) => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    listProblems(client, { skip, limit: PAGE, filters: active })
      .then((page) => {
        if (id !== request.current) return;
        setTotal(page.total);
        setProblems((previous) => (skip === 0 ? page.problems : [...previous, ...page.problems]));
      })
      .catch((cause) => id === request.current && setError(errorMessage(cause)))
      .finally(() => id === request.current && setLoading(false));
  };

  useEffect(() => {
    setCursor(0);
    setProblems([]);
    load(0, filters);
  }, [client, filters]);

  useEffect(() => {
    if (!loading && !error && problems.length < total && cursor >= problems.length - 5) {
      load(problems.length, filters);
    }
  }, [cursor, loading, problems.length, total]);

  useKeys((input, key) => {
    if (searching) {
      if (key.return) {
        setSearching(false);
        return setFilters({ ...filters, search: searchText.trim() || undefined });
      }
      if (key.escape) {
        setSearching(false);
        return setSearchText(filters.search ?? '');
      }
      return setSearchText(applyKey(searchText, input, key));
    }
    if (key.escape) return back();
    if (key.upArrow || input === 'k') return setCursor((value) => Math.max(0, value - 1));
    if (key.downArrow || input === 'j') {
      return setCursor((value) => Math.min(problems.length - 1, value + 1));
    }
    if (key.pageUp) return setCursor((value) => Math.max(0, value - height));
    if (key.pageDown || input === ' ') {
      return setCursor((value) => Math.min(problems.length - 1, value + height));
    }
    if (key.return) {
      const problem = problems[cursor];
      if (problem) go({ name: 'problem', slug: problem.slug });
      return;
    }
    if (input === '/') return setSearching(true);
    if (input === 'd') {
      const next = DIFFICULTIES[(DIFFICULTIES.indexOf(filters.difficulty) + 1) % DIFFICULTIES.length];
      return setFilters({ ...filters, difficulty: next });
    }
    if (input === 's') {
      const next = STATUSES[(STATUSES.indexOf(filters.status) + 1) % STATUSES.length];
      return setFilters({ ...filters, status: next });
    }
  });

  const start = Math.max(0, Math.min(cursor - Math.floor(height / 2), problems.length - height));
  const visible = problems.slice(start, start + height);
  const width = cols;
  // marker 3 + status 2 + number 6 + gaps + difficulty 8 + acceptance 8 + premium 3
  const titleWidth = Math.max(10, Math.min(72, width - 32));

  return (
    <Box flexDirection="column" width={cols}>
      <TitleBar
        section="Problems"
        info={
          problems.length > 0
            ? `${cursor + 1} of ${total}`
            : loading
              ? ''
              : '0 found'
        }
      />
      <Text> </Text>
      <Text wrap="truncate-end">
        {' '}
        <Chip
          name="Difficulty"
          value={filters.difficulty ? filters.difficulty[0] + filters.difficulty.slice(1).toLowerCase() : 'All'}
          color={filters.difficulty ? DIFFICULTY_COLOR[filters.difficulty] : undefined}
        />
        <Chip
          name="Status"
          value={filters.status ? STATUS_LABEL[filters.status] : 'All'}
          color={filters.status ? C.blue : undefined}
        />
        <Text color={C.muted}>Search </Text>
        {searching ? (
          <>
            {searchText}
            <Cursor />
          </>
        ) : filters.search ? (
          <Text color={C.accent} bold>
            {filters.search}
          </Text>
        ) : (
          <Text color={C.faint}>none</Text>
        )}
      </Text>
      <Text color={C.faint} wrap="truncate-end">
        {'        #  '}
        {'Title'.padEnd(titleWidth)}
        {' Level   Accepted'}
      </Text>
      <Box flexDirection="column" height={height}>
        {visible.map((problem, index) => {
          const selected = start + index === cursor;
          const solved = problem.status === 'ac';
          const mark = solved ? '✔' : problem.status === 'notac' ? '◐' : ' ';
          const title =
            problem.title.length > titleWidth
              ? problem.title.slice(0, titleWidth - 1) + '…'
              : problem.title.padEnd(titleWidth);
          return (
            <Text key={problem.slug} wrap="truncate-end" backgroundColor={selected ? C.select : undefined}>
              <Text color={C.accent}>{selected ? ' ❯ ' : '   '}</Text>
              <Text color={solved ? C.ok : C.medium}>{mark} </Text>
              <Text color={C.muted}>{problem.id.padStart(4)}  </Text>
              <Text color={selected ? C.accent : solved ? C.muted : undefined} bold={selected}>
                {title}
              </Text>
              <Text color={difficultyColor(problem.difficulty)}> {problem.difficulty.padEnd(7)}</Text>
              <Text color={C.muted}>{problem.acRate.toFixed(1).padStart(5)}% </Text>
              <Text color={C.accent}>{(problem.paidOnly ? '★' : ' ').padEnd(Math.max(2, width - titleWidth - 30))}</Text>
            </Text>
          );
        })}
        {!loading && !error && problems.length === 0 ? (
          <Text color={C.muted}>   No problems match these filters.</Text>
        ) : null}
      </Box>
      {loading ? <Spinner label="Loading problems…" /> : <Text color={C.bad}> {error || ' '}</Text>}
      {searching ? (
        <Keys
          items={[
            ['enter', 'apply'],
            ['esc', 'cancel'],
          ]}
        />
      ) : (
        <Keys
          items={[
            ['↑↓', 'move'],
            ['enter', 'open'],
            ['/', 'search'],
            ['d', 'difficulty'],
            ['s', 'status'],
            ['esc', 'back'],
          ]}
        />
      )}
      <StatusLine hint="★ premium" />
    </Box>
  );
}
