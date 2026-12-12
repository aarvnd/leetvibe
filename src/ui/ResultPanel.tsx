import { Box, Text } from 'ink';
import type { Verdict } from '../api/judge.js';
import { SELECTED } from './AiPane.js';
import { C } from './kit.js';

interface Part {
  text: string;
  color?: string;
  bg?: string;
  bold?: boolean;
}
type Line = Part[];

function percentile(value: number | null): Part[] {
  return value == null ? [] : [{ text: `  beats ${value.toFixed(1)}%`, color: C.ok }];
}

function field(name: string, value: string, color?: string): Line[] {
  const rows = value.split('\n');
  return rows.map((row, index) => [
    { text: `   ${index === 0 ? name.padEnd(9) : ' '.repeat(9)} `, color: C.muted },
    { text: row, color },
  ]);
}

/** The plain text of one result line. */
export function lineText(line: Line): string {
  return line.map((part) => part.text).join('');
}

/** The first line shown for a scroll position. */
export function resultStart(count: number, height: number, scroll: number): number {
  return Math.max(0, Math.min(scroll, count - height));
}

export function verdictLines(verdict: Verdict): Line[] {
  const lines: Line[] = [];
  const tone = verdict.ok ? C.ok : C.bad;
  const counts =
    verdict.passed != null && verdict.total != null
      ? `${verdict.passed}/${verdict.total} testcases passed`
      : '';
  lines.push([
    { text: ` ${verdict.ok ? '✔' : '✘'} ${verdict.title.toUpperCase()} `, bg: tone, color: 'black', bold: true },
    {
      text: '  ' + [verdict.kind === 'run' ? 'Run' : 'Submission', counts].filter(Boolean).join(' · '),
      color: C.muted,
    },
  ]);
  const runtime = verdict.runtime === 'N/A' ? '' : verdict.runtime;
  const memory = verdict.memory === 'N/A' ? '' : verdict.memory;
  if (runtime || memory) {
    lines.push([]);
    if (runtime) {
      lines.push([
        { text: ' Runtime  ', color: C.muted },
        { text: runtime, bold: true },
        ...percentile(verdict.runtimePercentile),
      ]);
    }
    if (memory) {
      lines.push([
        { text: ' Memory   ', color: C.muted },
        { text: memory, bold: true },
        ...percentile(verdict.memoryPercentile),
      ]);
    }
  }
  if (verdict.error) {
    lines.push([]);
    for (const row of verdict.error.split('\n')) lines.push([{ text: ` ${row}`, color: C.bad }]);
  }
  // Failing cases first: they are what the user needs to see.
  const ordered = [...verdict.cases].sort((a, b) => Number(a.ok) - Number(b.ok));
  for (const testcase of ordered) {
    const number = verdict.cases.indexOf(testcase) + 1;
    lines.push([]);
    lines.push([
      {
        text: verdict.kind === 'run' ? ` ${testcase.ok ? '✔' : '✘'} Case ${number}` : ' ✘ Failed testcase',
        color: testcase.ok ? C.ok : C.bad,
        bold: true,
      },
    ]);
    lines.push(...field('Input', testcase.input));
    lines.push(...field('Output', testcase.output, testcase.ok ? undefined : C.bad));
    lines.push(...field('Expected', testcase.expected, testcase.ok ? undefined : C.ok));
    if (testcase.stdout.trim()) lines.push(...field('Stdout', testcase.stdout.trimEnd(), C.muted));
  }
  return lines;
}

export function ResultPanel({
  verdict,
  height,
  scroll,
  pick,
}: {
  verdict: Verdict;
  height: number;
  scroll: number;
  /** Mouse selection: the selected columns of a line, if any */
  pick?: (row: number) => [number, number] | null;
}) {
  const lines = verdictLines(verdict);
  const start = resultStart(lines.length, height, scroll);
  return (
    <Box flexDirection="column" height={height}>
      {lines.slice(start, start + height).map((line, index) => {
        const columns = pick?.(start + index);
        if (columns) {
          const text = lineText(line);
          return (
            <Text key={index} wrap="truncate-end">
              {text.slice(0, columns[0])}
              <Text backgroundColor={SELECTED} color="white">
                {text.slice(columns[0], columns[1]) || ' '}
              </Text>
              {text.slice(columns[1])}
            </Text>
          );
        }
        return (
        <Text key={index} wrap="truncate-end">
          {line.length === 0
            ? ' '
            : line.map((part, at) => (
                <Text key={at} color={part.color} backgroundColor={part.bg} bold={part.bold}>
                  {part.text}
                </Text>
              ))}
        </Text>
        );
      })}
    </Box>
  );
}
