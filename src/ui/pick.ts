/** A mouse selection over lines of text: line and column of where the drag started and where it is now. */
export type Spot = [number, number];
export interface Pick {
  a: Spot;
  b: Spot;
}
export interface PickRange {
  first: Spot;
  last: Spot;
}

/** Both ends in reading order, or null when nothing is selected yet (a plain click). */
export function pickRange(pick: Pick | null): PickRange | null {
  if (!pick) return null;
  const [first, last] =
    pick.a[0] < pick.b[0] || (pick.a[0] === pick.b[0] && pick.a[1] <= pick.b[1]) ? [pick.a, pick.b] : [pick.b, pick.a];
  return first[0] === last[0] && first[1] === last[1] ? null : { first, last };
}

/** The selected columns [from, to) of one line, or null when the line is not selected. */
export function pickColumns(range: PickRange | null, row: number, length: number): [number, number] | null {
  if (!range || row < range.first[0] || row > range.last[0]) return null;
  return [
    row === range.first[0] ? Math.min(length, range.first[1]) : 0,
    row === range.last[0] ? Math.min(length, range.last[1]) : length,
  ];
}

/** The selected text, lines joined with newlines. */
export function pickedText(range: PickRange | null, lines: string[]): string {
  if (!range) return '';
  const out: string[] = [];
  for (let row = range.first[0]; row <= Math.min(range.last[0], lines.length - 1); row++) {
    const line = lines[row] ?? '';
    const [from, to] = pickColumns(range, row, line.length)!;
    out.push(line.slice(from, to));
  }
  return out.join('\n');
}
