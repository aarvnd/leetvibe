import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { normalizeRun, normalizeSubmit } from '../src/api/judge.js';
import { decryptCookie, deriveKey } from '../src/auth/chromium.js';
import { buildGrid, currentStreak, dayKey, level, longestStreak } from '../src/lib/heatmap.js';
import { buildMessages, wrapText } from '../src/ai/prompts.js';
import { APPLE_URL, isApple, pickModel, serverPlace, stripThinking } from '../src/ai/local.js';
import { startDeviceLogin, waitForDeviceLogin } from '../src/sync/device.js';
import { SHEET_PROBLEMS, SHEETS } from '../src/data/sheets.js';
import { isProblemRef } from '../src/lib/text.js';
import { sheetRows, sheetSlugs } from '../src/ui/Sheets.js';
import { parseMouse } from '../src/ui/mouse.js';
import { editorText, editReduce, highlight, selectedText, type EditorState } from '../src/lib/editor.js';
import { renderProblem } from '../src/lib/render.js';
import { commitMessage, filesFor, folderFor, parseRepo, type SyncItem } from '../src/sync/layout.js';

const DAY = 86_400;

function encrypt(plain: Buffer, key: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]);
}

describe('chromium cookie decryption', () => {
  const key = deriveKey('test-password');

  it('decrypts an old-format value', () => {
    expect(decryptCookie(encrypt(Buffer.from('abc123'), key), key, '.leetcode.com')).toBe('abc123');
  });

  it('drops the host hash of the new format', () => {
    const hash = crypto.createHash('sha256').update('.leetcode.com').digest();
    const encrypted = encrypt(Buffer.concat([hash, Buffer.from('token-value')]), key);
    expect(decryptCookie(encrypted, key, '.leetcode.com')).toBe('token-value');
  });

  it('rejects an unknown format', () => {
    expect(() => decryptCookie(Buffer.from('v11xxxx'), key, '.leetcode.com')).toThrow();
  });
});

describe('heatmap', () => {
  const today = new Date(Date.UTC(2026, 11, 9, 15)); // a Wednesday
  const key = dayKey(today);

  it('counts a streak that includes today', () => {
    const calendar = { [key]: 1, [key - DAY]: 2, [key - 2 * DAY]: 1, [key - 4 * DAY]: 5 };
    expect(currentStreak(calendar, today)).toBe(3);
  });

  it('keeps the streak alive before the first submission of the day', () => {
    expect(currentStreak({ [key - DAY]: 1, [key - 2 * DAY]: 1 }, today)).toBe(2);
    expect(currentStreak({ [key - 2 * DAY]: 1 }, today)).toBe(0);
  });

  it('finds the longest streak', () => {
    const calendar = { [key]: 1, [key - 5 * DAY]: 1, [key - 6 * DAY]: 1, [key - 7 * DAY]: 1 };
    expect(longestStreak(calendar)).toBe(3);
  });

  it('builds a grid that ends on today', () => {
    const grid = buildGrid({ [key]: 4 }, 10, today);
    expect(grid.rows).toHaveLength(7);
    expect(grid.rows[0]).toHaveLength(10);
    expect(grid.rows[3]![9]).toBe(4); // Wednesday of the last week
    expect(grid.rows[4]![9]).toBeNull(); // Thursday is in the future
    expect(grid.months.filter(Boolean).length).toBeGreaterThan(0);
  });

  it('maps counts to levels', () => {
    expect([0, 1, 3, 7, 20].map(level)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('verdicts', () => {
  it('marks a failing sample run as Wrong Answer', () => {
    const verdict = normalizeRun(
      {
        run_success: true,
        correct_answer: false,
        status_msg: 'Accepted',
        code_answer: ['[0,1]', '[0,0]'],
        expected_code_answer: ['[0,1]', '[1,2]'],
        compare_result: '10',
        total_testcases: 2,
        status_runtime: '0 ms',
      },
      '[2,7,11,15]\n9\n[3,2,4]\n6',
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.title).toBe('Wrong Answer');
    expect(verdict.passed).toBe(1);
    expect(verdict.cases[1]).toMatchObject({ ok: false, input: '[3,2,4]\n6', expected: '[1,2]' });
  });

  it('reports a compile error from a run', () => {
    const verdict = normalizeRun(
      { run_success: false, status_msg: 'Compile Error', full_compile_error: 'Line 3: error' },
      '1',
    );
    expect(verdict).toMatchObject({ ok: false, title: 'Compile Error', error: 'Line 3: error' });
    expect(verdict.cases).toHaveLength(0);
  });

  it('reads an accepted submission', () => {
    const verdict = normalizeSubmit({
      status_msg: 'Accepted',
      total_correct: 63,
      total_testcases: 63,
      status_runtime: '2 ms',
      runtime_percentile: 98.5,
    });
    expect(verdict).toMatchObject({ ok: true, passed: 63, total: 63, runtimePercentile: 98.5 });
  });

  it('shows the failed testcase of a rejected submission', () => {
    const verdict = normalizeSubmit({
      status_msg: 'Wrong Answer',
      input_formatted: 'nums = [3,3], target = 6',
      code_output: '[0,0]',
      expected_output: '[0,1]',
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.cases[0]).toMatchObject({ output: '[0,0]', expected: '[0,1]' });
  });
});

describe('problem rendering', () => {
  it('turns statement HTML into wrapped text', () => {
    const lines = renderProblem(
      '<p>Given <code>nums</code>, return 10<sup>4</sup>.</p><ul><li>one</li><li>two</li></ul>',
      40,
    );
    const text = lines.join('\n');
    expect(text).toContain('Given nums, return 10^4.');
    expect(text).toContain('one');
    expect(lines.every((line) => line.length <= 40)).toBe(true);
  });
});

describe('github sync layout', () => {
  const item: SyncItem = {
    id: '1035',
    slug: 'uncrossed-lines',
    title: 'Uncrossed Lines',
    difficulty: 'Medium',
    content: '<p>statement</p>',
    lang: 'python3',
    code: 'class Solution: pass',
    runtime: '4 ms',
    memory: '47 MB',
    runtimePercentile: 40.1599,
    memoryPercentile: 7.51,
  };

  it('reads repo names in every common form', () => {
    for (const input of ['me/dsa', 'https://github.com/me/dsa', 'https://github.com/me/dsa.git', 'git@github.com:me/dsa.git']) {
      expect(parseRepo(input)).toEqual({ owner: 'me', repo: 'dsa' });
    }
    expect(parseRepo('not a repo')).toBeNull();
  });

  it('reuses an existing folder for the same problem', () => {
    expect(folderFor(item, ['1105-uncrossed-lines', '1-two-sum'])).toBe('1105-uncrossed-lines');
    expect(folderFor(item, ['1-two-sum', '99-not-uncrossed-lines-x'])).toBe('1035-uncrossed-lines');
  });

  it('writes the code file and a README', () => {
    const files = filesFor(item, []);
    expect(files.map((file) => file.path)).toEqual([
      '1035-uncrossed-lines/uncrossed-lines.py',
      '1035-uncrossed-lines/README.md',
    ]);
    expect(files[0]!.content).toBe('class Solution: pass\n');
    expect(files[1]!.content).toContain('<h2><a href="https://leetcode.com/problems/uncrossed-lines">Uncrossed Lines</a></h2>');
    expect(files[1]!.content).toContain('Difficulty-Medium-orange');
  });

  it('formats the commit message', () => {
    expect(commitMessage(item)).toBe('Time: 4 ms (40.16%) | Memory: 47 MB (7.51%) - LeetVibe');
    expect(commitMessage({ ...item, runtimePercentile: null })).toBe('Time: 4 ms | Memory: 47 MB (7.51%) - LeetVibe');
  });
});

describe('built-in editor', () => {
  const start = (text: string, row = 0, col = 0): EditorState => ({ lines: text.split('\n'), row, col });

  it('types, indents after a colon and saves with one trailing newline', () => {
    let state = start('def f():', 0, 8);
    state = editReduce(state, { type: 'newline' });
    state = editReduce(state, { type: 'insert', text: 'return 1' });
    expect(editorText(state)).toBe('def f():\n    return 1\n');
  });

  it('pastes several lines without adding indentation', () => {
    const state = editReduce(start('    x', 0, 5), { type: 'paste', text: 'a\r\n  b\rc' });
    expect(state.lines).toEqual(['    xa', '  b', 'c']);
    expect([state.row, state.col]).toEqual([2, 1]);
  });

  it('backspace removes a whole indent and joins lines', () => {
    let state = editReduce(start('        x', 0, 8), { type: 'backspace' });
    expect(state.lines[0]).toBe('    x');
    state = editReduce(start('ab\ncd', 1, 0), { type: 'backspace' });
    expect(state.lines).toEqual(['abcd']);
    expect(state.col).toBe(2);
  });

  it('a closing bracket steps back one level', () => {
    const state = editReduce(start('        ', 0, 8), { type: 'insert', text: '}' });
    expect(state.lines[0]).toBe('    }');
  });

  it('colors keywords, strings and comments', () => {
    const kinds = (line: string, lang: string) => highlight(line, lang).filter((p) => p.kind !== 'plain').map((p) => `${p.kind}:${p.text}`);
    expect(kinds('return foo("a") # hi', 'python3')).toEqual(['keyword:return', 'call:foo', 'string:"a"', 'comment:# hi']);
    expect(kinds('int x = 10; // n', 'java')).toEqual(['keyword:int', 'number:10', 'comment:// n']);
  });
});

describe('ai help', () => {
  it('prefers a code model and hides thinking', () => {
    expect(pickModel(['nomic-embed-text', 'llama3', 'qwen-coder'])).toBe('qwen-coder');
    expect(pickModel(['nomic-embed-text', 'llama3'])).toBe('llama3');
    expect(pickModel(['a', 'b'], 'b')).toBe('b');
    expect(stripThinking('<think>hmm</think>Use a map.')).toBe('Use a map.');
    expect(stripThinking('<think>still going')).toBe('');
  });

  it('gives the model the problem, the code and the question', () => {
    const messages = buildMessages(
      { title: '1. Two Sum', statement: 'Find two numbers.', lang: 'Python3', code: 'pass', lastResult: 'Wrong Answer' },
      [],
      'hint please',
    );
    expect(messages[0]!.role).toBe('system');
    expect(messages[1]!.content).toContain('Find two numbers.');
    expect(messages[1]!.content).toContain('Wrong Answer');
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'hint please' });
  });

  it('gives a small model less text', () => {
    const long = 'x'.repeat(9000);
    const history = Array.from({ length: 10 }, (_, i) => ({ role: 'user' as const, content: `turn ${i} ${long}` }));
    const messages = buildMessages(
      { title: '1. Two Sum', statement: long, lang: 'Python3', code: long, lastResult: long },
      history,
      'hint please',
      true,
    );
    const total = messages.reduce((sum, message) => sum + message.content.length, 0);
    expect(total).toBeLessThan(10000);
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'hint please' });
    expect(messages).toHaveLength(3 + 4 + 1);
  });

  it('treats the Mac model as on this machine', () => {
    expect(isApple(APPLE_URL)).toBe(true);
    expect(isApple('http://127.0.0.1:11434/v1')).toBe(false);
    expect(serverPlace(APPLE_URL)).toBe('runs on this machine');
  });

  it('wraps long lines', () => {
    const lines = wrapText('one two three four five six seven', 12);
    expect(lines.every((line) => line.length <= 12)).toBe(true);
    expect(lines.join(' ')).toBe('one two three four five six seven');
  });
});

describe('selection and mouse', () => {
  const doc: EditorState = { lines: ['abc', 'def', 'ghi'], row: 0, col: 1 };

  it('selects with shift+move or drag, and typing replaces it', () => {
    let state = editReduce(doc, { type: 'move', to: 'down', select: true });
    expect(selectedText(state)).toBe('bc\nd');
    state = editReduce(state, { type: 'insert', text: 'X' });
    expect(state.lines).toEqual(['aXef', 'ghi']);
    state = editReduce(editReduce(doc, { type: 'click', row: 2, col: 99 }), { type: 'drag', row: 1, col: 1 });
    expect(selectedText(state)).toBe('ef\nghi');
    expect(editReduce(state, { type: 'backspace' }).lines).toEqual(['abc', 'd']);
  });

  it('select all then delete empties the file; with no selection a line goes', () => {
    const all = editReduce(doc, { type: 'selectAll' });
    expect(editReduce(all, { type: 'deleteSelection' }).lines).toEqual(['']);
    expect(editReduce(doc, { type: 'deleteSelection' }).lines).toEqual(['def', 'ghi']);
    expect(selectedText(editReduce(all, { type: 'move', to: 'left' }))).toBe('');
  });

  it('reads terminal mouse reports', () => {
    expect(parseMouse('\x1b[<0;12;5M\x1b[<32;14;5M\x1b[<0;14;5m')).toEqual([
      { x: 12, y: 5, kind: 'down' },
      { x: 14, y: 5, kind: 'drag' },
      { x: 14, y: 5, kind: 'up' },
    ]);
    expect(parseMouse('[<65;3;3M')[0]!.kind).toBe('wheelDown');
    expect(parseMouse('\x1b[<2;3;3M')).toEqual([]);
  });
});

describe('github browser sign-in', () => {
  it('waits through pending and slow_down, then returns the token', async () => {
    const replies: object[] = [
      { device_code: 'dev', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 },
      { error: 'authorization_pending' },
      { error: 'slow_down', interval: 10 },
      { access_token: 'gho_token' },
    ];
    const bodies: Array<Record<string, string>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => replies.shift() };
    });
    const waits: number[] = [];
    const login = await startDeviceLogin('client');
    expect(login.userCode).toBe('ABCD-1234');
    const token = await waitForDeviceLogin('client', login, { wait: async (ms) => void waits.push(ms) });
    vi.unstubAllGlobals();
    expect(token).toBe('gho_token');
    expect(waits).toEqual([5000, 5000, 10000]);
    expect(bodies[0]).toEqual({ client_id: 'client', scope: 'repo' });
    expect(bodies[1]!.device_code).toBe('dev');
  });
});

describe('sheets', () => {
  it('every sheet has sane data and every problem is known', () => {
    expect(SHEETS.length).toBeGreaterThan(10);
    expect(new Set(SHEETS.map((sheet) => sheet.id)).size).toBe(SHEETS.length);
    for (const sheet of SHEETS) {
      const slugs = sheetSlugs(sheet);
      expect(slugs.length).toBeGreaterThan(20);
      expect(new Set(slugs).size).toBe(slugs.length);
      expect(sheet.total).toBeGreaterThanOrEqual(slugs.length);
      for (const slug of slugs) {
        const problem = SHEET_PROBLEMS[slug];
        expect(problem, slug).toBeDefined();
        expect(isProblemRef(problem![0], slug)).toBe(true);
      }
    }
    expect(sheetSlugs(SHEETS.find((sheet) => sheet.id === 'blind-75')!)).toHaveLength(75);
    expect(sheetSlugs(SHEETS.find((sheet) => sheet.id === 'neetcode-150')!)).toContain('two-sum');
  });

  it('counts solved problems per section', () => {
    const sheet = SHEETS[0]!;
    const first = sheet.sections[0]!;
    const rows = sheetRows(sheet, new Set([first.slugs[0]!]));
    expect(rows[0]).toEqual({ kind: 'section', name: first.name, done: 1, count: first.slugs.length });
    expect(rows[1]).toEqual({ kind: 'problem', slug: first.slugs[0] });
  });
});

describe('opening an editor', () => {
  const config = { lang: 'python3', workspace: '/tmp/leetvibe-test' };

  it('says so when the editor is not on this computer, instead of starting it', async () => {
    const { openInEditor, onPath } = await import('../src/lib/workspace.js');
    expect(onPath('leetvibe-no-such-editor')).toBe(false);
    expect(onPath('/no/such/folder/editor')).toBe(false);
    // "code" is a GUI editor name; a path that does not exist must not be spawned.
    expect(openInEditor({ ...config, editor: '/no/such/folder/code' }, '/tmp/x.py')).toBe('missing');
    expect(openInEditor({ ...config, editor: 'leetvibe-no-such-editor' }, '/tmp/x.py')).toBe('missing');
  });
});
