import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Problem } from '../api/queries.js';
import type { Config } from './config.js';
import { suspendMouse } from './terminal.js';
import { assertProblemRef, insideRoot } from './text.js';

export const LANGUAGES: Array<{ slug: string; name: string; ext: string }> = [
  { slug: 'python3', name: 'Python3', ext: 'py' },
  { slug: 'cpp', name: 'C++', ext: 'cpp' },
  { slug: 'java', name: 'Java', ext: 'java' },
  { slug: 'javascript', name: 'JavaScript', ext: 'js' },
  { slug: 'typescript', name: 'TypeScript', ext: 'ts' },
  { slug: 'golang', name: 'Go', ext: 'go' },
  { slug: 'rust', name: 'Rust', ext: 'rs' },
  { slug: 'c', name: 'C', ext: 'c' },
  { slug: 'csharp', name: 'C#', ext: 'cs' },
  { slug: 'kotlin', name: 'Kotlin', ext: 'kt' },
  { slug: 'swift', name: 'Swift', ext: 'swift' },
  { slug: 'python', name: 'Python2', ext: 'py2.py' },
  { slug: 'ruby', name: 'Ruby', ext: 'rb' },
  { slug: 'php', name: 'PHP', ext: 'php' },
  { slug: 'dart', name: 'Dart', ext: 'dart' },
  { slug: 'scala', name: 'Scala', ext: 'scala' },
];

export function languageName(slug: string): string {
  return LANGUAGES.find((lang) => lang.slug === slug)?.name ?? slug;
}

/** Language to use for a problem: the configured one if the problem offers it, else its first. */
export function pickLanguage(problem: Problem, preferred: string): string {
  if (problem.snippets.some((snippet) => snippet.langSlug === preferred)) return preferred;
  return problem.snippets[0]?.langSlug ?? preferred;
}

export function problemDir(config: Config, problem: Pick<Problem, 'id' | 'slug'>): string {
  assertProblemRef(problem.id, problem.slug);
  return insideRoot(config.workspace, `${problem.id.padStart(4, '0')}-${problem.slug}`);
}

/** Path of the solution file, created from LeetCode's starter code the first time. */
export function solutionPath(config: Config, problem: Pick<Problem, 'id' | 'slug'>, lang: string): string {
  const ext = LANGUAGES.find((entry) => entry.slug === lang)?.ext ?? 'txt';
  return path.join(problemDir(config, problem), `solution.${ext}`);
}

export function ensureSolution(config: Config, problem: Problem, lang: string): string {
  const file = solutionPath(config, problem, lang);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const starter = problem.snippets.find((snippet) => snippet.langSlug === lang)?.code ?? '';
    fs.writeFileSync(file, starter.endsWith('\n') ? starter : starter + '\n');
  }
  return file;
}

/** Path of the testcases file (one argument per line), created from the problem's examples. */
export function ensureTestcases(config: Config, problem: Problem): string {
  const dir = problemDir(config, problem);
  const file = path.join(dir, 'testcases.txt');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, problem.exampleTestcases.join('\n') + '\n');
  }
  return file;
}

export function readTestcases(config: Config, problem: Problem): string {
  return fs.readFileSync(ensureTestcases(config, problem), 'utf8').replace(/\n+$/, '');
}

const GUI_EDITORS = new Set(['code', 'cursor', 'windsurf', 'zed', 'subl', 'mate', 'idea', 'open', 'notepad']);

/** True when the command can be started: a file that exists, or a name found on the PATH. */
export function onPath(command: string): boolean {
  if (command.includes('/') || command.includes('\\')) return fs.existsSync(command);
  const finder = process.platform === 'win32' ? 'where' : 'which';
  return spawnSync(finder, [command], { stdio: 'ignore' }).status === 0;
}

export function resolveEditor(config: Config): { command: string; args: string[]; gui: boolean } {
  const configured = config.editor || process.env.VISUAL || process.env.EDITOR || '';
  let parts = configured.split(' ').filter(Boolean);
  if (parts.length === 0) {
    if (onPath('code')) parts = ['code'];
    else if (process.platform === 'darwin' && fs.existsSync('/Applications/Visual Studio Code.app')) {
      parts = ['open', '-a', 'Visual Studio Code'];
    } else if (onPath('vim')) parts = ['vim'];
    else parts = [process.platform === 'win32' ? 'notepad' : 'nano'];
  }
  const command = parts[0]!;
  return { command, args: parts.slice(1), gui: GUI_EDITORS.has(path.basename(command)) };
}

/**
 * Open a file in the user's editor.
 * GUI editors open in the background and the app stays usable.
 * Terminal editors take over the terminal until they exit.
 * 'missing' = the editor command is not on this computer; nothing was opened.
 */
export function openInEditor(config: Config, file: string): 'background' | 'done' | 'missing' {
  const editor = resolveEditor(config);
  if (!onPath(editor.command)) return 'missing';
  if (editor.gui) {
    const args = editor.args.filter((arg) => arg !== '-w' && arg !== '--wait');
    // Without a listener, a failed start would end the whole app.
    spawn(editor.command, [...args, file], { detached: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
    return 'background';
  }
  const stdin = process.stdin;
  const wasRaw = stdin.isTTY && stdin.isRaw;
  if (wasRaw) stdin.setRawMode(false);
  let failed = false;
  try {
    failed = Boolean(suspendMouse(() => spawnSync(editor.command, [...editor.args, file], { stdio: 'inherit' })).error);
  } finally {
    if (wasRaw) stdin.setRawMode(true);
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  }
  return failed ? 'missing' : 'done';
}
