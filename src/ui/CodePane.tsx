import { Box, Text } from 'ink';
import { highlight, selection, type CodePart, type EditorState } from '../lib/editor.js';
import { C } from './kit.js';

const COLORS: Record<CodePart['kind'], string | undefined> = {
  plain: undefined,
  keyword: C.purple,
  string: C.ok,
  comment: C.faint,
  number: C.accent,
  call: C.blue,
};
const SELECTED = '#264F78';

/** Where code text sits inside the pane; the mouse handler uses the same numbers. */
export function codeGeometry(editor: EditorState, width: number, focused: boolean) {
  const gutter = String(editor.lines.length).length + 1;
  const room = Math.max(10, width - gutter - 1);
  // Scroll sideways with the cursor on long lines
  const shift = focused ? Math.max(0, editor.col - room + 4) : 0;
  return { gutter, room, shift };
}

function CodeLine({
  text,
  lang,
  cursor,
  from,
  to,
  pastEnd,
}: {
  text: string;
  lang: string;
  cursor: number | null;
  /** Selected columns [from, to) */
  from: number;
  to: number;
  /** The selection continues on the next line */
  pastEnd: boolean;
}) {
  const parts = highlight(text, lang);
  const cuts = new Set([from, to, ...(cursor == null ? [] : [cursor, cursor + 1])]);
  const nodes = [];
  let offset = 0;
  for (const part of parts) {
    let start = 0;
    for (let index = 1; index <= part.text.length; index++) {
      if (index < part.text.length && !cuts.has(offset + index)) continue;
      const at = offset + start;
      const isCursor = cursor === at && index - start === 1;
      const isSelected = at >= from && at < to;
      nodes.push(
        <Text
          key={at}
          color={isSelected ? 'white' : COLORS[part.kind]}
          backgroundColor={isSelected && !isCursor ? SELECTED : undefined}
          inverse={isCursor}
        >
          {part.text.slice(start, index)}
        </Text>,
      );
      start = index;
    }
    offset += part.text.length;
  }
  if (cursor != null && cursor >= text.length) nodes.push(<Text key="cursor" inverse>{' '}</Text>);
  else if (pastEnd) nodes.push(<Text key="eol" backgroundColor={SELECTED}>{' '}</Text>);
  return <>{nodes}</>;
}

/** The code editor view: line numbers, light syntax colors, selection, block cursor when focused. */
export function CodePane({
  editor,
  lang,
  top,
  height,
  width,
  focused,
  pick,
}: {
  editor: EditorState;
  lang: string;
  /** First visible line */
  top: number;
  height: number;
  width: number;
  focused: boolean;
  /** Mouse selection when not editing: the selected columns of a line, if any */
  pick?: (row: number) => [number, number] | null;
}) {
  const { gutter, room, shift } = codeGeometry(editor, width, focused);
  const range = focused ? selection(editor) : null;
  const visible = editor.lines.slice(top, top + height);
  return (
    <Box flexDirection="column" height={height}>
      {visible.map((line, index) => {
        const row = top + index;
        const current = focused && row === editor.row;
        const inRange = range != null && row >= range.start.row && row <= range.end.row;
        const picked = focused ? null : pick?.(row);
        const from = picked ? picked[0] : inRange ? (row === range.start.row ? range.start.col : 0) - shift : -1;
        const to = picked ? picked[1] : inRange ? (row === range.end.row ? range.end.col : line.length) - shift : -1;
        return (
          <Text key={row} wrap="truncate-end">
            <Text color={current ? C.accent : C.faint}>{String(row + 1).padStart(gutter)} </Text>
            <CodeLine
              text={line.slice(shift, shift + room)}
              lang={lang}
              cursor={current ? editor.col - shift : null}
              from={from}
              to={to}
              pastEnd={inRange && row < range.end.row}
            />
          </Text>
        );
      })}
    </Box>
  );
}
