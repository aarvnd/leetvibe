import { describe, expect, it } from 'vitest';
import { pickColumns, pickedText, pickRange } from '../src/ui/pick.js';

const lines = ['class Solution {', '  int x = 1;', '}'];

describe('mouse selection', () => {
  it('a plain click selects nothing', () => {
    expect(pickRange({ a: [1, 3], b: [1, 3] })).toBeNull();
    expect(pickedText(null, lines)).toBe('');
  });

  it('copies part of one line', () => {
    expect(pickedText(pickRange({ a: [0, 6], b: [0, 14] }), lines)).toBe('Solution');
  });

  it('copies across lines, also when dragged backwards', () => {
    const forward = pickedText(pickRange({ a: [0, 6], b: [2, 1] }), lines);
    const backward = pickedText(pickRange({ a: [2, 1], b: [0, 6] }), lines);
    expect(forward).toBe('Solution {\n  int x = 1;\n}');
    expect(backward).toBe(forward);
  });

  it('stops at the end of a line and of the text', () => {
    expect(pickColumns(pickRange({ a: [1, 2], b: [1, 99] }), 1, lines[1]!.length)).toEqual([2, 12]);
    expect(pickedText(pickRange({ a: [2, 0], b: [9, 5] }), lines)).toBe('}');
  });
});
