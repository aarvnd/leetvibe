/** Text buffer of the built-in editor. Pure functions, so they are easy to test. */
export interface Position {
  row: number;
  col: number;
}

export interface EditorState extends Position {
  lines: string[];
  /** Other end of the selection; the cursor is the moving end */
  anchor?: Position | null;
}

type MoveTo = 'up' | 'down' | 'left' | 'right' | 'home' | 'end' | 'pageUp' | 'pageDown';

export type EditorAction =
  | { type: 'set'; text: string }
  | { type: 'insert'; text: string }
  | { type: 'paste'; text: string }
  | { type: 'newline' }
  | { type: 'backspace' }
  | { type: 'delete' }
  | { type: 'tab' }
  | { type: 'move'; to: MoveTo; page?: number; select?: boolean }
  | { type: 'selectAll' }
  /** Delete the selection, or the current line when nothing is selected */
  | { type: 'deleteSelection' }
  | ({ type: 'click' } & Position)
  | ({ type: 'drag' } & Position);

const INDENT = '    ';

export function editorText(state: EditorState): string {
  return state.lines.join('\n').replace(/\n*$/, '') + '\n';
}

function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, INDENT);
}

/** Selection in document order, or null when nothing is selected. */
export function selection(state: EditorState): { start: Position; end: Position } | null {
  const anchor = state.anchor;
  if (!anchor || (anchor.row === state.row && anchor.col === state.col)) return null;
  const cursor = { row: state.row, col: state.col };
  const anchorFirst = anchor.row < cursor.row || (anchor.row === cursor.row && anchor.col < cursor.col);
  return anchorFirst ? { start: anchor, end: cursor } : { start: cursor, end: anchor };
}

export function selectedText(state: EditorState): string {
  const range = selection(state);
  if (!range) return '';
  const { start, end } = range;
  if (start.row === end.row) return state.lines[start.row]!.slice(start.col, end.col);
  return [
    state.lines[start.row]!.slice(start.col),
    ...state.lines.slice(start.row + 1, end.row),
    state.lines[end.row]!.slice(0, end.col),
  ].join('\n');
}

function removeSelection(state: EditorState): EditorState {
  const range = selection(state);
  if (!range) return { ...state, anchor: null };
  const { start, end } = range;
  const joined = state.lines[start.row]!.slice(0, start.col) + state.lines[end.row]!.slice(end.col);
  return {
    lines: [...state.lines.slice(0, start.row), joined, ...state.lines.slice(end.row + 1)],
    row: start.row,
    col: start.col,
    anchor: null,
  };
}

function clamp(state: EditorState, position: Position): Position {
  const row = Math.max(0, Math.min(state.lines.length - 1, position.row));
  return { row, col: Math.max(0, Math.min(state.lines[row]!.length, position.col)) };
}

function insert(state: EditorState, raw: string): EditorState {
  const parts = normalize(raw).split('\n');
  const line = state.lines[state.row] ?? '';
  const before = line.slice(0, state.col);
  const after = line.slice(state.col);
  if (parts.length === 1) {
    const lines = [...state.lines];
    lines[state.row] = before + parts[0] + after;
    return { lines, row: state.row, col: state.col + parts[0]!.length, anchor: null };
  }
  const last = parts[parts.length - 1]!;
  const middle = [before + parts[0], ...parts.slice(1, -1), last + after];
  const lines = [...state.lines.slice(0, state.row), ...middle, ...state.lines.slice(state.row + 1)];
  return { lines, row: state.row + parts.length - 1, col: last.length, anchor: null };
}

function move(state: EditorState, to: MoveTo, page = 10): Position {
  const line = state.lines[state.row] ?? '';
  const lastRow = state.lines.length - 1;
  const at = (row: number): Position => ({ row, col: Math.min(state.col, state.lines[row]!.length) });
  switch (to) {
    case 'left':
      if (state.col > 0) return { row: state.row, col: state.col - 1 };
      return state.row > 0 ? { row: state.row - 1, col: state.lines[state.row - 1]!.length } : state;
    case 'right':
      if (state.col < line.length) return { row: state.row, col: state.col + 1 };
      return state.row < lastRow ? { row: state.row + 1, col: 0 } : state;
    case 'up':
      return at(Math.max(0, state.row - 1));
    case 'down':
      return at(Math.min(lastRow, state.row + 1));
    case 'pageUp':
      return at(Math.max(0, state.row - page));
    case 'pageDown':
      return at(Math.min(lastRow, state.row + page));
    case 'home': {
      const first = line.match(/^ */)?.[0].length ?? 0;
      return { row: state.row, col: state.col === first ? 0 : first };
    }
    case 'end':
      return { row: state.row, col: line.length };
  }
}

export function editReduce(state: EditorState, action: EditorAction): EditorState {
  const here: Position = { row: state.row, col: state.col };
  switch (action.type) {
    case 'set': {
      const lines = normalize(action.text).replace(/\n$/, '').split('\n');
      const row = Math.min(state.row, lines.length - 1);
      return { lines, row, col: Math.min(state.col, lines[row]!.length), anchor: null };
    }
    case 'move': {
      const next = move(state, action.to, action.page);
      return { ...state, row: next.row, col: next.col, anchor: action.select ? (state.anchor ?? here) : null };
    }
    case 'selectAll': {
      const last = state.lines.length - 1;
      return { ...state, anchor: { row: 0, col: 0 }, row: last, col: state.lines[last]!.length };
    }
    case 'click':
      return { ...state, ...clamp(state, action), anchor: null };
    case 'drag':
      return { ...state, ...clamp(state, action), anchor: state.anchor ?? here };
    case 'deleteSelection': {
      if (selection(state)) return removeSelection(state);
      if (state.lines.length === 1) return { lines: [''], row: 0, col: 0, anchor: null };
      const lines = state.lines.filter((_, index) => index !== state.row);
      const row = Math.min(state.row, lines.length - 1);
      return { lines, row, col: Math.min(state.col, lines[row]!.length), anchor: null };
    }
  }

  // Everything below changes text: typing over a selection replaces it.
  if (selection(state)) {
    const cleared = removeSelection(state);
    if (action.type === 'backspace' || action.type === 'delete') return cleared;
    state = cleared;
  }
  const line = state.lines[state.row] ?? '';
  switch (action.type) {
    case 'paste':
      return insert(state, action.text);
    case 'insert': {
      // A closing bracket typed on an empty indented line moves one level back.
      if (/^[}\])]$/.test(action.text) && /^ +$/.test(line.slice(0, state.col)) && state.col >= INDENT.length) {
        const lines = [...state.lines];
        lines[state.row] = line.slice(INDENT.length);
        return insert({ lines, row: state.row, col: state.col - INDENT.length }, action.text);
      }
      return insert(state, action.text);
    }
    case 'tab':
      return insert(state, ' '.repeat(INDENT.length - (state.col % INDENT.length)));
    case 'newline': {
      const before = line.slice(0, state.col);
      const base = before.match(/^ */)?.[0] ?? '';
      const deeper = /[:{([]\s*$/.test(before) ? INDENT : '';
      return insert(state, '\n' + base + deeper);
    }
    case 'backspace': {
      if (state.col > 0) {
        const before = line.slice(0, state.col);
        const count = /^ +$/.test(before) && state.col % INDENT.length === 0 ? INDENT.length : 1;
        const lines = [...state.lines];
        lines[state.row] = line.slice(0, state.col - count) + line.slice(state.col);
        return { lines, row: state.row, col: state.col - count, anchor: null };
      }
      if (state.row === 0) return { ...state, anchor: null };
      const previous = state.lines[state.row - 1]!;
      const lines = [...state.lines.slice(0, state.row - 1), previous + line, ...state.lines.slice(state.row + 1)];
      return { lines, row: state.row - 1, col: previous.length, anchor: null };
    }
    case 'delete': {
      if (state.col < line.length) {
        const lines = [...state.lines];
        lines[state.row] = line.slice(0, state.col) + line.slice(state.col + 1);
        return { ...state, lines, anchor: null };
      }
      if (state.row >= state.lines.length - 1) return { ...state, anchor: null };
      const lines = [
        ...state.lines.slice(0, state.row),
        line + state.lines[state.row + 1]!,
        ...state.lines.slice(state.row + 2),
      ];
      return { ...state, lines, anchor: null };
    }
  }
}

export interface CodePart {
  text: string;
  kind: 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'call';
}

const KEYWORDS = new Set(
  `abstract and as assert async await bool boolean break case catch char class const continue def default del do
double elif else enum except extends false False final finally float fn for func function if impl implements import
in int interface is lambda let long match mut new nil None not null or package pass private protected pub public
raise return self static string String struct super switch this throw throws true True try type typeof use var
void while with yield`.split(/\s+/),
);
const HASH_COMMENTS = new Set(['python', 'python3', 'ruby', 'php']);

/** Very light syntax coloring that works acceptably across the LeetCode languages. */
export function highlight(line: string, lang: string): CodePart[] {
  const comment = HASH_COMMENTS.has(lang) ? '#.*$' : '\\/\\/.*$';
  const pattern = new RegExp(
    `(${comment})|("(?:[^"\\\\]|\\\\.)*"?|'(?:[^'\\\\]|\\\\.)*'?)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_]\\w*)`,
    'g',
  );
  const parts: CodePart[] = [];
  let at = 0;
  for (const match of line.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > at) parts.push({ text: line.slice(at, index), kind: 'plain' });
    const text = match[0];
    const kind: CodePart['kind'] = match[1]
      ? 'comment'
      : match[2]
        ? 'string'
        : match[3]
          ? 'number'
          : KEYWORDS.has(text)
            ? 'keyword'
            : line[index + text.length] === '('
              ? 'call'
              : 'plain';
    parts.push({ text, kind });
    at = index + text.length;
  }
  if (at < line.length) parts.push({ text: line.slice(at), kind: 'plain' });
  return parts;
}
