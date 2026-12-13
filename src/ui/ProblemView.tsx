import fs from 'node:fs';
import path from 'node:path';
import { Box, Text } from 'ink';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { detectAi, isApple, streamChat, stripThinking, type AiServer, type ChatMessage } from '../ai/local.js';
import { answerCode, buildMessages, PRESETS } from '../ai/prompts.js';
import {
  JudgeTimeout,
  normalizeRun,
  normalizeSubmit,
  poll,
  startRun,
  startSubmit,
  type Verdict,
} from '../api/judge.js';
import {
  getProblem,
  latestAccepted,
  submissionCode,
  submissionList,
  type Problem,
  type SubmissionSummary,
} from '../api/queries.js';
import { copyText } from '../lib/clipboard.js';
import { editorText, editReduce, selectedText, selection } from '../lib/editor.js';
import { renderProblem } from '../lib/render.js';
import {
  ensureTestcases,
  languageName,
  openInEditor,
  resolveEditor,
  pickLanguage,
  readTestcases,
  solutionPath,
} from '../lib/workspace.js';
import { fetchItem, toItem } from '../sync/index.js';
import { jobs } from '../sync/jobs.js';
import { AiPane, aiLines, aiWindow, SELECTED, type AiTurn } from './AiPane.js';
import { HistoryPane, submittedAt } from './HistoryPane.js';
import { codeGeometry, CodePane } from './CodePane.js';
import { useScreenMouse } from './mouse.js';
import { useApp } from './context.js';
import { C, difficultyColor, Keys, Pill, TitleBar, type KeyItem } from './kit.js';
import { pickColumns, pickedText, pickRange, type Pick } from './pick.js';
import { lineText, ResultPanel, resultStart, verdictLines } from './ResultPanel.js';
import { StatusLine } from './StatusLine.js';
import { applyKey, errorMessage, Spinner, useKeys, useTermSize } from './util.js';

type Phase = 'idle' | 'confirm' | 'confirmReset' | 'confirmUse' | 'running' | 'submitting' | 'waiting';
/** command = single-key shortcuts, edit = typing goes to the code, ai = typing goes to the question */
type Mode = 'command' | 'edit' | 'ai';
type Tab = 'code' | 'result' | 'history' | 'ai';
interface Pending {
  kind: 'run' | 'submit';
  id: string;
  dataInput: string;
  code: string;
}

const TAB_NAMES: Record<Tab, string> = {
  code: 'Code',
  result: 'Result',
  history: 'Submissions',
  ai: 'AI help',
};

const HEADING = /^(Example \d+:|Constraints:|Note:|Follow[- ]up:)\s*(.*)$/;
const LABEL = /^(\s*)(Input|Output|Explanation):(.*)$/;


/** One line of the problem statement, with headings and labels colored. */
function StatementLine({ line, from, to }: { line: string; from?: number; to?: number }) {
  if (from != null && to != null) {
    // Part of a mouse selection: plain text with the chosen part highlighted
    return (
      <Text wrap="truncate-end">
        {line.slice(0, from)}
        <Text backgroundColor={SELECTED} color="white">
          {line.slice(from, to) || ' '}
        </Text>
        {line.slice(to)}
      </Text>
    );
  }
  const heading = line.match(HEADING);
  if (heading) {
    return (
      <Text wrap="truncate-end">
        <Text color={C.accent} bold>
          {heading[1]}
        </Text>
        {heading[2] ? ` ${heading[2]}` : ''}
      </Text>
    );
  }
  const label = line.match(LABEL);
  if (label) {
    return (
      <Text wrap="truncate-end">
        {label[1]}
        <Text color={C.blue} bold>
          {label[2]}
        </Text>
        <Text color={C.faint}>:</Text>
        {label[3]}
      </Text>
    );
  }
  const bullet = line.match(/^(\s*)•(.*)$/);
  if (bullet) {
    return (
      <Text wrap="truncate-end">
        {bullet[1]}
        <Text color={C.accent}>•</Text>
        {bullet[2]}
      </Text>
    );
  }
  return <Text wrap="truncate-end">{line || ' '}</Text>;
}

function describeVerdict(verdict: Verdict | null): string {
  if (!verdict) return '';
  const failing = verdict.cases.find((testcase) => !testcase.ok);
  return [
    `${verdict.kind === 'run' ? 'Run' : 'Submission'}: ${verdict.title}`,
    verdict.passed != null ? `${verdict.passed}/${verdict.total} testcases passed` : '',
    verdict.error,
    failing ? `Input: ${failing.input}\nOutput: ${failing.output}\nExpected: ${failing.expected}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function ProblemView({ slug }: { slug: string }) {
  const { client, user, config, go, back } = useApp();
  const { cols, rows } = useTermSize();

  const [problem, setProblem] = useState<Problem | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<Mode>('command');
  const [tab, setTab] = useState<Tab>('code');
  const [scroll, setScroll] = useState(0);
  const [paneScroll, setPaneScroll] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState('');

  const [editor, dispatch] = useReducer(editReduce, {
    lines: [''],
    row: 0,
    col: 0,
  });
  const touched = useRef(false);
  const lastPaste = useRef(0);
  const codeTop = useRef(0);
  const followed = useRef(0);
  /** Mouse selection in the statement: line and column of both ends */
  const [picked, setPicked] = useState<Pick | null>(null);
  /** Mouse selection in the right pane (AI answer, a submission's code, the result) */
  const [panePick, setPanePick] = useState<Pick | null>(null);
  const [, repaint] = useState(0);

  const [server, setServer] = useState<AiServer | null | undefined>(undefined);
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const history = useRef<ChatMessage[]>([]);
  const [aiBack, setAiBack] = useState(0);

  // Submissions tab: the list, the chosen row, and the code of the one being looked at
  const [subs, setSubs] = useState<SubmissionSummary[] | undefined>(undefined);
  const [subsError, setSubsError] = useState('');
  const [subPick, setSubPick] = useState(0);
  const [viewing, setViewing] = useState<{ item: SubmissionSummary; code: string } | null>(null);
  const subsAsked = useRef(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    getProblem(client, slug)
      .then((value) => {
        if (!alive) return;
        if (value) setProblem(value);
        else setLoadError('Problem not found.');
      })
      .catch((error) => alive && setLoadError(errorMessage(error)));
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, [client, slug]);

  // Layout: question and work pane side by side when there is room, stacked otherwise.
  const sideBySide = cols >= 100;
  const total = Math.max(8, rows - 9);
  const leftBox = sideBySide ? Math.floor(cols / 2) : cols;
  const rightBox = sideBySide ? cols - leftBox - 1 : cols;
  const statementHeight = sideBySide ? total : Math.max(3, Math.floor((total - 3) * 0.4));
  const paneHeight = sideBySide ? total : Math.max(3, total - 3 - statementHeight);
  const contentHeight = paneHeight - 1;
  /** First line shown of the submission being looked at */
  const viewTop = viewing
    ? Math.min(paneScroll, Math.max(0, viewing.code.split('\n').length - (contentHeight - 1)))
    : 0;
  const paneWidth = rightBox - 4;

  const lang = problem ? pickLanguage(problem, config.lang) : config.lang;
  const file = problem ? solutionPath(config, problem, lang) : '';
  const code = editorText(editor);
  const description = useMemo(
    () => (problem?.content ? renderProblem(problem.content, leftBox - 4) : []),
    [problem, leftBox],
  );
  const maxScroll = Math.max(0, description.length - statementHeight);

  // Latest values for timers and async work
  const live = useRef({ code, mode });
  live.current = { code, mode };

  // Load the saved solution, or LeetCode's starter code.
  useEffect(() => {
    if (!problem) return;
    let text: string;
    let saved = true;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      saved = false;
      text = problem.snippets.find((snippet) => snippet.langSlug === lang)?.code ?? '';
    }
    touched.current = false;
    dispatch({ type: 'set', text });
    // Solved before, but not on this computer: show the last accepted code instead of the starter.
    if (saved || !user || problem.status !== 'ac') return;
    let alive = true;
    latestAccepted(client, problem.slug, lang)
      .then((accepted) => {
        if (!alive || !accepted || accepted.lang !== lang || touched.current || fs.existsSync(file)) return;
        dispatch({ type: 'set', text: accepted.code });
        const when = submittedAt(accepted.timestamp);
        setNotice(`Loaded your accepted solution${when ? ` from ${when}` : ''}. It is saved when you edit it.`);
      })
      .catch(() => {
        // keep the starter code
      });
    return () => {
      alive = false;
    };
  }, [problem, lang, file]);

  // Save while typing.
  useEffect(() => {
    if (!file || !touched.current) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, code);
  }, [code, file]);

  // Pick up changes made in an outside editor.
  useEffect(() => {
    if (!file) return;
    const timer = setInterval(() => {
      if (live.current.mode === 'edit') return;
      try {
        const text = fs.readFileSync(file, 'utf8');
        if (text.replace(/\n*$/, '\n') !== live.current.code) {
          touched.current = false;
          dispatch({ type: 'set', text });
        }
      } catch {
        // not saved yet
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [file]);

  // Keep the cursor in view when it moves; the wheel may scroll away from it.
  const maxTop = Math.max(0, editor.lines.length - contentHeight);
  if (editor.row !== followed.current) {
    followed.current = editor.row;
    if (editor.row < codeTop.current) codeTop.current = editor.row;
    else if (editor.row >= codeTop.current + contentHeight) codeTop.current = editor.row - contentHeight + 1;
  }
  codeTop.current = Math.max(0, Math.min(maxTop, codeTop.current));

  // Where the right pane sits on screen (1-based), for the mouse
  const paneX = sideBySide ? leftBox + 4 : 3;
  const paneY = sideBySide ? 4 : statementHeight + 7;

  // Read the repo early, so the push after "Accepted" is quick.
  const github = config.github;
  useEffect(() => {
    if (github && user) jobs.warm(github);
  }, [github?.repo, github?.mode, Boolean(user)]);

  /** Runs in the background (see sync/jobs.ts); the status line shows how it went. */
  const pushToGitHub = (solution: Parameters<typeof toItem>[1] | null) => {
    if (!problem || !config.github) return;
    jobs.enqueuePush(config.github, () =>
      solution ? toItem(problem, solution) : fetchItem(client, slug, problem),
    );
    setNotice('Pushing to GitHub in the background. You can keep going.');
  };

  const wait = async (job: Pending) => {
    try {
      const raw = await poll(client, slug, job.id);
      const next = job.kind === 'run' ? normalizeRun(raw, job.dataInput) : normalizeSubmit(raw);
      setVerdict(next);
      setPending(null);
      setTab('result');
      setPaneScroll(0);
      setNotice('');
      setPhase('idle');
      if (job.kind === 'submit' && subsAsked.current) void loadSubs();
      if (job.kind === 'submit' && next.ok && config.github?.auto) {
        pushToGitHub({
          lang,
          code: job.code,
          runtime: next.runtime,
          memory: next.memory,
          runtimePercentile: next.runtimePercentile,
          memoryPercentile: next.memoryPercentile,
        });
      }
    } catch (error) {
      if (error instanceof JudgeTimeout) {
        setPending(job);
        setNotice('LeetCode has not answered yet. Press w to keep waiting (nothing is resubmitted).');
      } else {
        setNotice(errorMessage(error));
      }
      setPhase('idle');
    }
  };

  const judge = async (kind: 'run' | 'submit') => {
    if (!problem) return;
    if (!user) return setNotice('Sign in to run and submit: go back and type /login');
    setPhase(kind === 'run' ? 'running' : 'submitting');
    setNotice('');
    try {
      const base = { slug, questionId: problem.questionId, lang, code };
      const dataInput = kind === 'run' ? readTestcases(config, problem) : '';
      const id =
        kind === 'run' ? await startRun(client, { ...base, dataInput }) : await startSubmit(client, base);
      await wait({ kind, id, dataInput, code });
    } catch (error) {
      setNotice(errorMessage(error));
      setPhase('idle');
    }
  };

  const ask = async (text: string, shown: string) => {
    if (!server || !problem || streaming != null) return;
    const controller = new AbortController();
    abort.current = controller;
    setQuestion('');
    setTurns((previous) => [...previous, { role: 'user', text: shown }]);
    setStreaming('');
    setAiBack(0);
    let answer = '';
    try {
      const messages = buildMessages(
        {
          title: `${problem.id}. ${problem.title}`,
          statement: description.join('\n'),
          lang: languageName(lang),
          code,
          lastResult: describeVerdict(verdict),
        },
        history.current,
        text,
        isApple(server.baseUrl),
      );
      for await (const delta of streamChat(server, messages, controller.signal)) {
        answer += delta;
        setStreaming(stripThinking(answer));
      }
    } catch (error) {
      if (!controller.signal.aborted) answer += `\n[${errorMessage(error)}]`;
    }
    const final = stripThinking(answer) || (controller.signal.aborted ? '(stopped)' : '(no answer)');
    history.current = [
      ...history.current,
      { role: 'user', content: text },
      { role: 'assistant', content: final },
    ];
    setTurns((previous) => [...previous, { role: 'assistant', text: final }]);
    setStreaming(null);
  };

  /** Copies the code of the latest answer, or the whole answer when it has no code block. */
  const copyAnswer = () => {
    const last = streaming ?? [...turns].reverse().find((turn) => turn.role === 'assistant')?.text;
    if (!last) return setNotice('No answer to copy yet.');
    const code = answerCode(last);
    copy(code ?? last, code ? 'the code from the answer' : 'the answer');
  };

  const openAi = () => {
    setTab('ai');
    setMode('ai');
    if (!server) {
      setServer(undefined);
      void detectAi(config.ai).then(setServer);
    }
  };

  const openOutside = (target: string) => {
    const result = openInEditor(config, target);
    if (result === 'missing') {
      return setNotice(`Could not start "${resolveEditor(config).command}". Set your editor with /editor <command>.`);
    }
    setNotice(
      result === 'background'
        ? `Opened ${target} in your editor`
        : `Back from your editor (${new Date().toLocaleTimeString()})`,
    );
  };

  const edit = (action: Parameters<typeof dispatch>[0]) => {
    touched.current = true;
    dispatch(action);
  };

  const reset = () => {
    if (!problem) return;
    edit({
      type: 'set',
      text: problem.snippets.find((snippet) => snippet.langSlug === lang)?.code ?? '',
    });
    setNotice(`Code reset to the ${languageName(lang)} starter.`);
  };

  const loadSubs = async () => {
    if (!user) return;
    subsAsked.current = true;
    setSubsError('');
    try {
      const list = await submissionList(client, slug);
      setSubs(list);
      setSubPick((value) => Math.min(value, Math.max(0, list.length - 1)));
    } catch (error) {
      setSubsError(errorMessage(error));
    }
  };

  const openHistory = () => {
    setTab('history');
    setPaneScroll(0);
    if (!subsAsked.current) void loadSubs();
  };

  const showSubmission = async (item: SubmissionSummary) => {
    setNotice('Loading that submission…');
    try {
      const detail = await submissionCode(client, item.id, slug);
      if (!detail) return setNotice('LeetCode did not return the code of that submission.');
      setViewing({ item, code: detail.code });
      setPaneScroll(0);
      setNotice('');
    } catch (error) {
      setNotice(errorMessage(error));
    }
  };

  const applySubmission = () => {
    if (!viewing || !file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, viewing.code);
    edit({ type: 'set', text: viewing.code });
    setViewing(null);
    setTab('code');
    const when = submittedAt(viewing.item.timestamp);
    setNotice(`Your code is now the submission${when ? ` from ${when}` : ''}.`);
  };

  // Statement selection in reading order
  const pickedRange = pickRange(picked);
  const pickedColumns = (row: number) => pickColumns(pickedRange, row, (description[row] ?? '').length);

  /** The text the right pane shows now, where its lines start on screen, and the first line shown */
  const paneText = (): { lines: string[]; top: number; y: number; x: number } | null => {
    if (tab === 'ai' && server) {
      const lines = aiLines(turns, streaming, paneWidth).map((line) => line.text);
      return { lines, top: aiWindow(lines.length, contentHeight, aiBack).start, y: paneY + 2, x: paneX };
    }
    if (tab === 'history' && viewing) {
      const lines = viewing.code.split('\n');
      const { gutter } = codeGeometry({ lines, row: 0, col: 0 }, paneWidth, false);
      return { lines, top: viewTop, y: paneY + 2, x: paneX + gutter + 1 };
    }
    if (tab === 'result' && verdict) {
      const lines = verdictLines(verdict).map(lineText);
      return { lines, top: resultStart(lines.length, contentHeight, paneScroll), y: paneY + 1, x: paneX };
    }
    return null;
  };
  const panePickedRange = pickRange(panePick);
  useEffect(() => setPanePick(null), [tab, viewing, verdict]);
  const paneColumns = (lines: string[]) => (row: number) => pickColumns(panePickedRange, row, (lines[row] ?? '').length);

  const copy = (text: string, what: string) => {
    if (!text) return;
    copyText(text);
    setNotice(`Copied ${what} to the clipboard.`);
  };

  const tabOrder: Tab[] = verdict ? ['code', 'result', 'history', 'ai'] : ['code', 'history', 'ai'];

  useScreenMouse((event) => {
    if (!problem?.content || phase === 'confirm' || phase === 'confirmReset' || phase === 'confirmUse') return;
    const inPane =
      event.x >= paneX - 2 &&
      event.x < paneX + paneWidth + 2 &&
      event.y >= paneY - 1 &&
      event.y <= paneY + contentHeight + 1;
    if (event.kind === 'wheelUp' || event.kind === 'wheelDown') {
      const step = event.kind === 'wheelUp' ? -3 : 3;
      if (!inPane) return setScroll((value) => Math.max(0, Math.min(maxScroll, value + step)));
      if (tab === 'result') return setPaneScroll((value) => Math.max(0, value + step));
      if (tab === 'ai') return setAiBack((value) => Math.max(0, value - step));
      if (tab === 'history') {
        if (viewing) return setPaneScroll((value) => Math.max(0, value + step));
        return setSubPick((value) => Math.max(0, Math.min((subs?.length ?? 1) - 1, value + Math.sign(step))));
      }
      if (tab === 'code') {
        codeTop.current = Math.max(0, Math.min(maxTop, codeTop.current + step));
        repaint((value) => value + 1);
      }
      return;
    }
    // Selecting text in the right pane: the AI answer, a submission's code, the result
    const text = paneText();
    if (text) {
      const bottom = tab === 'ai' ? text.y + Math.max(1, contentHeight - 3) : paneY + contentHeight + 1;
      const over = event.y >= text.y && event.y < bottom && event.x >= paneX && event.x < paneX + paneWidth;
      const spot: [number, number] = [
        Math.max(0, Math.min(text.lines.length - 1, text.top + event.y - text.y)),
        Math.max(0, event.x - text.x),
      ];
      if (event.kind === 'down' && over) {
        setPicked(null);
        return setPanePick({ a: spot, b: spot });
      }
      if (event.kind === 'drag' && panePick) return setPanePick({ a: panePick.a, b: spot });
      if (event.kind === 'up' && panePick) {
        if (panePickedRange) return copy(pickedText(panePickedRange, text.lines), 'the selected text');
        // A plain click: what a click there did before
        setPanePick(null);
        if (tab === 'ai') openAi();
        return;
      }
    }
    if (event.kind === 'down' && panePick) setPanePick(null);
    // The statement text starts at row 4, column 3 in both layouts.
    const overStatement =
      event.y >= 4 && event.y < 4 + statementHeight && event.x >= 2 && event.x < leftBox && (sideBySide || !inPane);
    const spot: [number, number] = [
      Math.max(0, Math.min(description.length - 1, scroll + event.y - 4)),
      Math.max(0, event.x - 3),
    ];
    if (event.kind === 'down' && overStatement) {
      if (mode !== 'command') setMode('command');
      return setPicked({ a: spot, b: spot });
    }
    if (event.kind === 'drag' && picked && !(mode === 'edit' && tab === 'code')) {
      return setPicked({ a: picked.a, b: spot });
    }
    if (event.kind === 'up') {
      if (pickedRange) {
        const lines = [];
        for (let row = pickedRange.first[0]; row <= pickedRange.last[0]; row++) {
          const [from, to] = pickedColumns(row)!;
          lines.push(description[row]!.slice(from, to));
        }
        copy(lines.join('\n'), 'the selected text');
      } else if (mode === 'edit' && selection(editor)) {
        copy(selectedText(editor), 'the selected code');
      }
      return;
    }
    if (event.kind === 'down' && picked) setPicked(null);
    const { gutter, shift } = codeGeometry(editor, paneWidth, mode === 'edit');
    const target = {
      row: codeTop.current + event.y - paneY - 1,
      col: event.x - paneX - gutter - 1 + shift,
    };
    if (event.kind === 'drag') {
      if (mode === 'edit' && tab === 'code') dispatch({ type: 'drag', ...target });
      return;
    }
    if (event.kind !== 'down') return;
    if (!inPane) {
      // A click anywhere outside the work pane ends editing and brings the main buttons back.
      if (mode !== 'command') setMode('command');
      return;
    }
    if (event.y === paneY) {
      let x = paneX;
      for (const name of tabOrder) {
        const width = TAB_NAMES[name].length + 2;
        if (event.x >= x && event.x < x + width) {
          if (name === 'ai') return openAi();
          if (name === 'history') return openHistory();
          setPaneScroll(0);
          setMode('command');
          return setTab(name);
        }
        x += width;
      }
      return;
    }
    if (tab === 'ai') return openAi();
    if (tab === 'code' && event.y > paneY) {
      setMode('edit');
      dispatch({ type: 'click', ...target });
    }
  });

  /** The single-letter actions; also what the buttons run when clicked. */
  const act = (input: string) => {
    if (!problem?.content) return;
    if (input === 'a') return openAi();
    if (phase !== 'idle') return;
    if (input === 'c') return copy(description.join('\n'), 'the whole question');
    if (input === 'h') return openHistory();
    if (input === 'l') return go({ name: 'lang' });
    if (input === 'x') return setPhase('confirmReset');
    if (input === 'o') return openOutside(file);
    if (input === 't') return openOutside(ensureTestcases(config, problem));
    if (input === 'r') return void judge('run');
    if (input === 's') {
      if (!user) return setNotice('Sign in to run and submit: go back and type /login');
      return setPhase('confirm');
    }
    if (input === 'w' && pending) {
      setPhase('waiting');
      setNotice('');
      return void wait(pending);
    }
    if (input === 'g') {
      if (!config.github) return setNotice('Connect a repo first: go back and type /github');
      if (!user) return setNotice('Sign in first: go back and type /login');
      return pushToGitHub(null);
    }
  };

  useKeys((input, key) => {
    if (phase === 'confirm') {
      if (input === 'y' || input === 'Y') void judge('submit');
      else setPhase('idle');
      return;
    }
    if (phase === 'confirmReset') {
      setPhase('idle');
      if (input === 'y' || input === 'Y') reset();
      return;
    }
    if (phase === 'confirmUse') {
      setPhase('idle');
      if (input === 'y' || input === 'Y') applySubmission();
      return;
    }

    if (mode === 'edit') {
      const extra = key as typeof key & { home?: boolean; end?: boolean };
      if (key.escape) return setMode('command');
      if (key.ctrl && input === 'r') return phase === 'idle' ? void judge('run') : undefined;
      if (input.length > 1 && !key.ctrl && !key.meta) {
        lastPaste.current = Date.now();
        return edit({ type: 'paste', text: input });
      }
      if (key.return) {
        // A line break that arrives right after pasted text is part of the paste: no auto-indent.
        if (Date.now() - lastPaste.current < 30) {
          lastPaste.current = Date.now();
          return edit({ type: 'paste', text: '\n' });
        }
        return edit({ type: 'newline' });
      }
      if (key.tab) return edit({ type: 'tab' });
      if (key.backspace || key.delete) return edit({ type: 'backspace' });
      if (key.ctrl && input === 'd') return edit({ type: 'delete' });
      if (key.ctrl && input === 'a') return dispatch({ type: 'selectAll' });
      if (key.ctrl && input === 'x') return edit({ type: 'deleteSelection' });
      if (key.ctrl && input === 'k') return phase === 'idle' ? setPhase('confirmReset') : undefined;
      if (key.ctrl && input === 'l') return phase === 'idle' ? go({ name: 'lang' }) : undefined;
      if (key.upArrow) return dispatch({ type: 'move', to: 'up', select: key.shift });
      if (key.downArrow) return dispatch({ type: 'move', to: 'down', select: key.shift });
      if (key.leftArrow) return dispatch({ type: 'move', to: 'left', select: key.shift });
      if (key.rightArrow) return dispatch({ type: 'move', to: 'right', select: key.shift });
      if (key.pageUp) return dispatch({ type: 'move', to: 'pageUp', page: contentHeight });
      if (key.pageDown) return dispatch({ type: 'move', to: 'pageDown', page: contentHeight });
      if (extra.home) return dispatch({ type: 'move', to: 'home', select: key.shift });
      if (extra.end || (key.ctrl && input === 'e'))
        return dispatch({ type: 'move', to: 'end', select: key.shift });
      if (input && !key.ctrl && !key.meta) return edit({ type: 'insert', text: input });
      return;
    }

    if (mode === 'ai') {
      if (key.ctrl && input === 'y') return copyAnswer();
      if (key.pageUp) return setAiBack((value) => value + Math.max(1, contentHeight - 4));
      if (key.pageDown) return setAiBack((value) => Math.max(0, value - Math.max(1, contentHeight - 4)));
      if (key.escape) {
        if (streaming != null) return abort.current?.abort();
        return setMode('command');
      }
      if (!server || streaming != null) return;
      if (key.return) {
        const text = question.trim();
        if (text) void ask(text, text);
        return;
      }
      const preset = question === '' ? PRESETS.find((entry) => entry.key === input) : undefined;
      if (preset) return void ask(preset.question, preset.label);
      return setQuestion(applyKey(question, input, key));
    }

    if (tab === 'history' && phase === 'idle') {
      if (viewing) {
        const lines = viewing.code.split('\n').length;
        if (key.escape) return setViewing(null);
        if (key.upArrow || input === 'k') return setPaneScroll((value) => Math.max(0, value - 1));
        if (key.downArrow || input === 'j') return setPaneScroll((value) => Math.min(Math.max(0, lines - contentHeight), value + 1));
        if (key.pageUp) return setPaneScroll((value) => Math.max(0, value - contentHeight));
        if (key.pageDown || input === ' ')
          return setPaneScroll((value) => Math.min(Math.max(0, lines - contentHeight), value + contentHeight));
        if (input === 'c') return copy(viewing.code, 'the submission code');
        if (input === 'u') {
          if (viewing.item.lang !== lang) {
            return setNotice(
              `That submission is ${languageName(viewing.item.lang)}; switch to it with l first, then press u.`,
            );
          }
          return setPhase('confirmUse');
        }
      } else if (subs && subs.length > 0) {
        if (key.upArrow || input === 'k') return setSubPick((value) => Math.max(0, value - 1));
        if (key.downArrow || input === 'j') return setSubPick((value) => Math.min(subs.length - 1, value + 1));
        if (key.return) return void showSubmission(subs[subPick]!);
      }
    }
    if (key.escape) return back();
    if (key.upArrow || input === 'k') return setScroll((value) => Math.max(0, value - 1));
    if (key.downArrow || input === 'j') return setScroll((value) => Math.min(maxScroll, value + 1));
    if (key.pageUp) return setScroll((value) => Math.max(0, value - statementHeight));
    if (key.pageDown || input === ' ') {
      return setScroll((value) => Math.min(maxScroll, value + statementHeight));
    }
    if (input === '[') return setPaneScroll((value) => Math.max(0, value - 5));
    if (input === ']') return setPaneScroll((value) => value + 5);
    if (!problem || !problem.content) return;

    if (key.tab || input === 'v') {
      setPaneScroll(0);
      const next = tabOrder[(tabOrder.indexOf(tab) + 1) % tabOrder.length]!;
      return next === 'history' ? openHistory() : setTab(next);
    }
    if (input === 'e' || input === 'i' || key.return) {
      setTab('code');
      return setMode('edit');
    }
    act(input);
  });

  if (loadError) {
    return (
      <Box flexDirection="column">
        <TitleBar section="Problem" />
        <Text> </Text>
        <Text color={C.bad}> {loadError}</Text>
        <Keys items={[['esc', 'back']]} />
      </Box>
    );
  }
  if (!problem) return <Spinner label="Loading problem…" />;

  const solved = problem.status === 'ac';
  const resultColor = verdict?.ok ? C.ok : C.bad;
  const paneColor =
    mode === 'edit' || mode === 'ai' ? C.accent : tab === 'result' && verdict ? resultColor : C.border;
  const tabs = tabOrder;
  const tabNames = TAB_NAMES;
  const resultScroll = verdict
    ? Math.min(paneScroll, Math.max(0, verdictLines(verdict).length - contentHeight))
    : 0;

  const scrollBy = (step: number) => setScroll((value) => Math.max(0, Math.min(maxScroll, value + step)));
  // Buttons that belong to the question
  const questionKeys: KeyItem[] = [
    ['↑', '', () => scrollBy(-3)],
    ['↓', 'scroll', () => scrollBy(3)],
    ['c', 'copy question', () => copy(description.join('\n'), 'the whole question')],
    ...(mode === 'command' ? ([['esc', 'back']] as KeyItem[]) : []),
  ];
  // Buttons that belong to the code / result / AI pane
  const paneKeys: KeyItem[] =
    phase === 'confirm' || phase === 'confirmReset' || phase === 'confirmUse'
      ? [
          ['y', 'yes'],
          ['n', 'no'],
        ]
      : mode === 'edit'
        ? [
            ['esc', 'done'],
            ['ctrl+r', 'run'],
            ['▸', 'submit', () => act('s')],
            ['ctrl+a', 'select all'],
            ['ctrl+x', selection(editor) ? 'delete selected' : 'delete line'],
            ['ctrl+k', 'reset'],
            ['ctrl+l', 'language'],
            ['▸', 'AI', () => act('a')],
            ['▸', 'tests', () => act('t')],
          ]
        : tab === 'history' && mode === 'command'
          ? viewing
            ? [
                ['↑↓', 'scroll'],
                ['u', 'use this code', () => setPhase('confirmUse')],
                ['c', 'copy code', () => copy(viewing.code, 'the submission code')],
                ['esc', 'list'],
                ['tab', 'pane'],
              ]
            : [
                ['↑↓', 'choose'],
                ['enter', 'show code', () => subs?.[subPick] && void showSubmission(subs[subPick]!)],
                ['e', 'edit'],
                ['tab', 'pane'],
                ['esc', 'back'],
              ]
          : mode === 'ai'
          ? [
              ['enter', 'ask'],
              ['1', 'hint'],
              ['2', 'explain'],
              ['3', 'review'],
              ['4', 'why failed'],
              ['5', 'solution'],
              ['ctrl+y', 'copy answer', () => copyAnswer()],
              ['pgup/pgdn', 'scroll'],
              ['esc', streaming != null ? 'stop' : 'done'],
            ]
          : [
              ['e', 'edit'],
              ['r', 'run'],
              ['s', 'submit'],
              ['a', 'AI'],
              ['t', 'tests'],
              ['l', 'language'],
              ['x', 'reset'],
              ['o', 'editor'],
              ['g', 'GitHub'],
              ['h', 'submissions'],
              ...(pending ? ([['w', 'wait']] as KeyItem[]) : []),
              ['tab', 'pane'],
            ];
  const questionBar = <Keys items={questionKeys} width={leftBox} />;
  const paneBar = <Keys items={paneKeys} width={rightBox} lines={2} />;

  return (
    <Box flexDirection="column" width={cols}>
      <Text wrap="truncate-end">
        <Pill color={difficultyColor(problem.difficulty)}>{problem.difficulty}</Pill>
        <Text bold>
          {' '}
          {problem.id}. {problem.title}
        </Text>
        {solved ? <Text color={C.ok}> ✔ Solved</Text> : null}
        {problem.status === 'notac' ? <Text color={C.medium}> ◐ Attempted</Text> : null}
        {problem.paidOnly ? <Text color={C.accent}> ★ Premium</Text> : null}
      </Text>
      <Text color={C.muted} wrap="truncate-end">
        {' '}
        {problem.tags.join('  ·  ') || ' '}
      </Text>
      <Box flexDirection={sideBySide ? 'row' : 'column'} gap={sideBySide ? 1 : 0}>
        <Box flexDirection="column">
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor={C.border}
            paddingX={1}
            width={leftBox}
            height={statementHeight + 2}
          >
            {problem.content ? (
              description
                .slice(scroll, scroll + statementHeight)
                .map((line, index) => {
                const columns = pickedColumns(scroll + index);
                return <StatementLine key={scroll + index} line={line} from={columns?.[0]} to={columns?.[1]} />;
              })
            ) : (
              <Text color={C.medium}>This is a premium problem and your account cannot open it.</Text>
            )}
          </Box>
          {questionBar}
        </Box>
        <Box flexDirection="column">
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor={paneColor}
            paddingX={1}
            width={rightBox}
            height={paneHeight + 2}
          >
            <Text wrap="truncate-end">
              {tabs.map((name) =>
                name === tab ? (
                  <Text key={name} backgroundColor={C.accent} color="black" bold>
                    {' '}
                    {tabNames[name]}{' '}
                  </Text>
                ) : (
                  <Text key={name} color={C.muted}>
                    {' '}
                    {tabNames[name]}{' '}
                  </Text>
                ),
              )}
              {tab === 'code' ? (
                <Text color={C.faint}>
                  {'  '}
                  {path.basename(file)} · {languageName(lang)}
                  {mode === 'edit' ? ` · line ${editor.row + 1}, col ${editor.col + 1}` : ''}
                </Text>
              ) : null}
            </Text>
            {tab === 'code' ? (
              <CodePane
                editor={editor}
                lang={lang}
                top={codeTop.current}
                height={contentHeight}
                width={paneWidth}
                focused={mode === 'edit'}
              />
            ) : tab === 'history' && viewing ? (
              <Box flexDirection="column" height={contentHeight}>
                <Text wrap="truncate-end" color={C.faint}>
                  {viewing.item.status} · {languageName(viewing.item.lang)} · {submittedAt(viewing.item.timestamp)}
                </Text>
                <CodePane
                  editor={{ lines: viewing.code.split('\n'), row: 0, col: 0 }}
                  lang={viewing.item.lang}
                  top={viewTop}
                  height={contentHeight - 1}
                  width={paneWidth}
                  focused={false}
                  pick={paneColumns(viewing.code.split('\n'))}
                />
              </Box>
            ) : tab === 'history' ? (
              <HistoryPane list={subs} error={subsError} signedIn={Boolean(user)} pick={subPick} height={contentHeight} />
            ) : tab === 'result' && verdict ? (
              <ResultPanel
                verdict={verdict}
                height={contentHeight}
                scroll={resultScroll}
                pick={paneColumns(verdictLines(verdict).map(lineText))}
              />
            ) : (
              <AiPane
                server={server}
                turns={turns}
                streaming={streaming}
                input={question}
                focused={mode === 'ai'}
                height={contentHeight}
                width={paneWidth}
                back={aiBack}
                pick={paneColumns(aiLines(turns, streaming, paneWidth).map((line) => line.text))}
              />
            )}
          </Box>
          {paneBar}
        </Box>
      </Box>
      {phase === 'running' ? (
        <Spinner label="Running on LeetCode…" />
      ) : phase === 'submitting' ? (
        <Spinner label="Submitting to LeetCode…" />
      ) : phase === 'waiting' ? (
        <Spinner label="Waiting for the verdict…" />
      ) : phase === 'confirm' ? (
        <Text wrap="truncate-end">
          {' '}
          <Text color={C.medium} bold>
            Submit your {languageName(lang)} solution to LeetCode?
          </Text>
          <Text color={C.accent} bold>
            {'  '}y
          </Text>
          <Text color={C.muted}> yes · any other key cancels</Text>
        </Text>
      ) : phase === 'confirmReset' ? (
        <Text color={C.medium} bold wrap="truncate-end">
          {' '}
          Replace your code with the {languageName(lang)} starter? This cannot be undone.
        </Text>
      ) : phase === 'confirmUse' ? (
        <Text color={C.medium} bold wrap="truncate-end">
          {' '}
          Replace your code with this submission? This cannot be undone.
          <Text color={C.accent}> y</Text>
          <Text color={C.muted}> yes · any other key cancels</Text>
        </Text>
      ) : notice ? (
        <Text color={C.medium} wrap="truncate-end">
          {' '}
          {notice}
        </Text>
      ) : (
        <Text color={C.faint} wrap="truncate-end">
          {' '}
          {mode === 'edit'
            ? 'Editing · saved automatically · drag or shift+arrows to select · typing replaces the selection'
            : mode === 'ai'
              ? 'Asking a model on this machine'
              : maxScroll > 0
                ? `Statement lines ${scroll + 1}–${Math.min(description.length, scroll + statementHeight)} of ${description.length}`
                : ' '}
        </Text>
      )}
      <StatusLine />
    </Box>
  );
}
