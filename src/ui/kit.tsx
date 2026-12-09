import { Box, Text, useStdin, useStdout, type DOMElement } from 'ink';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { setRegions } from './mouse.js';
import type { Difficulty } from '../api/queries.js';

/** Palette. Orange is the accent; easy / medium / hard follow LeetCode's own colors. */
export const C = {
  accent: '#FFA116',
  easy: '#00B8A3',
  medium: '#FFC01E',
  hard: '#FF375F',
  ok: '#2CBB5D',
  bad: '#EF4743',
  blue: '#58A6FF',
  purple: '#BC8CFF',
  muted: '#8B949E',
  faint: '#484F58',
  border: '#3D444D',
  select: '#263042',
};

export function difficultyColor(difficulty: Difficulty): string {
  return difficulty === 'Easy' ? C.easy : difficulty === 'Medium' ? C.medium : C.hard;
}

function channel(hex: string, index: number): number {
  return parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
}

/** Color at position t (0..1) along a list of hex stops. */
export function gradient(stops: string[], t: number): string {
  const scaled = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(scaled));
  const local = scaled - index;
  const from = stops[index]!;
  const to = stops[index + 1]!;
  return (
    '#' +
    [0, 1, 2]
      .map((i) =>
        Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * local)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

// 5-row pixel font. Only full blocks, so it looks the same in every terminal font.
const LETTERS: Record<string, string[]> = {
  L: ['X...', 'X...', 'X...', 'X...', 'XXXX'],
  E: ['XXXX', 'X...', 'XXX.', 'X...', 'XXXX'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..'],
  V: ['X...X', 'X...X', 'X...X', '.X.X.', '..X..'],
  I: ['X', 'X', 'X', 'X', 'X'],
  B: ['XXX.', 'X..X', 'XXX.', 'X..X', 'XXX.'],
};
const LOGO_ROWS = [0, 1, 2, 3, 4].map((row) =>
  'LEETVIBE'
    .split('')
    .map((letter) => LETTERS[letter]![row]!)
    .join('.')
    .replace(/X/g, '██')
    .replace(/\./g, '  '),
);
export const LOGO_WIDTH = LOGO_ROWS[0]!.length;
const LOGO_STOPS = [C.medium, C.accent, C.hard, C.purple];

/** The big gradient wordmark. */
export function Logo() {
  const step = 2;
  return (
    <Box flexDirection="column">
      {LOGO_ROWS.map((row, index) => (
        <Text key={index}>
          {Array.from({ length: Math.ceil(row.length / step) }, (_, chunk) => (
            <Text key={chunk} color={gradient(LOGO_STOPS, (chunk * step) / row.length)}>
              {row.slice(chunk * step, chunk * step + step)}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  );
}

/** Small filled label, e.g. a difficulty badge. */
export function Pill({ color, children }: { color: string; children: ReactNode }) {
  return (
    <Text backgroundColor={color} color="black" bold>
      {' '}
      {children}{' '}
    </Text>
  );
}

/** Top line of every screen: brand badge, section name, extra info. */
export function TitleBar({ section, info }: { section: string; info?: ReactNode }) {
  return (
    <Text wrap="truncate-end">
      <Pill color={C.accent}>LeetVibe</Pill>
      <Text bold> {section}</Text>
      {info ? <Text color={C.muted}>  {info}</Text> : null}
    </Text>
  );
}

export type KeyItem = [key: string, label: string, onPress?: () => void];

const SEQUENCES: Record<string, string> = {
  esc: '\x1b',
  enter: '\r',
  tab: '\t',
  space: ' ',
  '↑': '\x1b[A',
  '↓': '\x1b[B',
};

/** What the terminal would send for a key named on a button, or null when it is not one key. */
export function keySequence(name: string): string | null {
  if (SEQUENCES[name]) return SEQUENCES[name]!;
  const ctrl = name.match(/^ctrl\+([a-z])$/);
  if (ctrl) return String.fromCharCode(ctrl[1]!.charCodeAt(0) - 96);
  return [...name].length === 1 ? name : null;
}

/** Row and column (1-based) where an Ink element was drawn. */
export function screenPosition(node: DOMElement | null): { x: number; y: number } | null {
  let x = 1;
  let y = 1;
  for (let current = node; current; current = current.parentNode ?? null) {
    if (!current.yogaNode) return null;
    x += current.yogaNode.getComputedLeft();
    y += current.yogaNode.getComputedTop();
  }
  return node ? { x, y } : null;
}

/**
 * A button bar: each button shows its key, and clicking it presses that key (or runs onPress).
 * Buttons that do not fit in `width` continue on the next line, up to `lines`.
 */
export function Keys({ items, width, lines = 1 }: { items: KeyItem[]; width?: number; lines?: number }) {
  const { stdout } = useStdout();
  const { internal_eventEmitter: emitter } = useStdin() as ReturnType<typeof useStdin> & {
    internal_eventEmitter?: NodeJS.EventEmitter;
  };
  const limit = (width ?? stdout.columns ?? 80) - 1;
  const id = useId();
  const ref = useRef<DOMElement>(null);
  /** Label of the button under the pointer / just clicked */
  const [hover, setHover] = useState<string | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const timer = useRef<NodeJS.Timeout | null>(null);
  const press = (name: string, run: () => void) => {
    setPressed(name);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPressed(null), 160);
    run();
  };
  const nameOf = (item: KeyItem) => `${item[0]} ${item[1]}`;
  const clickable = (item: KeyItem) => Boolean(item[2] ?? keySequence(item[0]));
  const rows: Array<Array<{ item: KeyItem; text: string; offset: number }>> = [[]];
  let offset = 1;
  for (const item of items) {
    const text = item[1] ? ` ${item[0]}  ${item[1]} ` : ` ${item[0]} `;
    if (offset + text.length > limit) {
      if (rows.length >= lines) break;
      rows.push([]);
      offset = 1;
    }
    rows[rows.length - 1]!.push({ item, text, offset });
    offset += text.length + 1;
  }
  useEffect(() => {
    const at = screenPosition(ref.current);
    if (!at) return;
    setRegions(
      id,
      rows.flatMap((row, line) =>
        row.flatMap(({ item, text, offset: start }) => {
          const sequence = keySequence(item[0]);
          const run = item[2] ?? (sequence ? () => emitter?.emit('input', sequence) : null);
          if (!run) return [];
          const x1 = at.x + start;
          const name = nameOf(item);
          return [
            {
              y: at.y + line,
              x1,
              x2: x1 + text.length - 1,
              onPress: () => press(name, run),
              onHover: (over: boolean) => setHover((current) => (over ? name : current === name ? null : current)),
            },
          ];
        }),
      ),
    );
  });
  useEffect(
    () => () => {
      setRegions(id, null);
      if (timer.current) clearTimeout(timer.current);
    },
    [id],
  );
  return (
    <Box ref={ref} flexDirection="column" width={width} height={lines > 1 ? lines : undefined}>
      {rows.map((row, line) => (
        <Text key={line} wrap="truncate-end">
          {' '}
          {row.map(({ item }, index) => {
            const name = nameOf(item);
            if (!clickable(item)) {
              // Not one key (like ↑↓): shown as a plain hint, not as a button
              return (
                <Text key={index} color={C.muted}>
                  {' '}
                  <Text color={C.accent}>{item[0]}</Text>
                  {item[1] ? ` ${item[1]}   ` : '  '}
                </Text>
              );
            }
            const down = pressed === name;
            const over = hover === name;
            return (
              <Text key={index}>
                <Text backgroundColor={down ? C.accent : over ? '#3B4B66' : C.select}>
                  <Text
                    backgroundColor={down ? C.accent : over ? C.accent : '#3A2F1A'}
                    color={down || over ? 'black' : C.accent}
                    bold
                  >
                    {' '}
                    {item[0]}{' '}
                  </Text>
                  {item[1] ? (
                    <Text color={down ? 'black' : over ? 'white' : undefined} bold={over || down}>
                      {' '}
                      {item[1]}{' '}
                    </Text>
                  ) : null}
                </Text>{' '}
              </Text>
            );
          })}
        </Text>
      ))}
    </Box>
  );
}

/** Rounded box with a colored title on its first line. */
export function Card({
  title,
  children,
  width,
  grow,
  color = C.border,
}: {
  title?: string;
  children: ReactNode;
  width?: number;
  grow?: boolean;
  color?: string;
}) {
  return (
    <Box
      borderStyle="round"
      borderColor={color}
      paddingX={1}
      flexDirection="column"
      width={width}
      flexGrow={grow ? 1 : 0}
      flexShrink={grow ? 1 : 0}
    >
      {title ? (
        <Text color={C.muted} bold>
          {title.toUpperCase()}
        </Text>
      ) : null}
      {children}
    </Box>
  );
}

/** Horizontal progress bar. */
export function Bar({ value, total, width, color }: { value: number; total: number; width: number; color: string }) {
  const filled = total > 0 ? Math.min(width, Math.round((value / total) * width)) : 0;
  const shown = value > 0 ? Math.max(1, filled) : 0;
  return (
    <Text>
      <Text color={color}>{'━'.repeat(shown)}</Text>
      <Text color={C.faint}>{'━'.repeat(width - shown)}</Text>
    </Text>
  );
}
