import type { ChatMessage } from './local.js';

export interface AiContext {
  title: string;
  /** Problem statement as plain text */
  statement: string;
  lang: string;
  code: string;
  /** Short description of the last run or submission, if any */
  lastResult: string;
}

export const PRESETS: Array<{ key: string; label: string; question: string }> = [
  {
    key: '1',
    label: 'hint',
    question:
      'Give me one small hint that moves me forward. Do not write code and do not reveal the full approach.',
  },
  {
    key: '2',
    label: 'explain',
    question: 'Explain what this problem is asking in simple words, with one small example. No solution.',
  },
  {
    key: '3',
    label: 'review',
    question:
      'Review my current code: point out bugs and edge cases it misses, and give its time and space complexity. Do not rewrite it for me.',
  },
  {
    key: '4',
    label: 'why failed',
    question: 'My last run or submission did not pass. Explain the most likely reason using the result below.',
  },
  {
    key: '5',
    label: 'solution',
    question:
      'Give me the full working solution in the same language and with the same class and method signature as my code, ready to paste. Then explain the idea and its time and space complexity in a few lines.',
  },
];

const SYSTEM = `You are a patient coding-interview tutor inside a terminal app.
Help the user learn: by default give hints and explanations rather than finished solutions.
When the user asks for code or the full solution, give complete, correct, working code right away, without refusing or holding back.
Be short and concrete. Write plain text for a terminal: no markdown tables, no headings, short paragraphs, code in plain indented lines.`;

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '\n[cut]' : text;
}

/** Messages for the model: the tutor role, the problem and code as context, then the conversation. */
export function buildMessages(
  context: AiContext,
  history: ChatMessage[],
  question: string,
  /** A small model with a short context (the Mac's built-in one) gets less text. */
  compact = false,
): ChatMessage[] {
  const size = compact ? { text: 3000, result: 500, turns: 4, turn: 600 } : { text: 6000, result: 1500, turns: 8, turn: Infinity };
  const background = [
    `Problem: ${context.title}`,
    clip(context.statement, size.text),
    '',
    `My current ${context.lang} code:`,
    clip(context.code.trim() || '(nothing written yet)', size.text),
    ...(context.lastResult ? ['', `Last result: ${clip(context.lastResult, size.result)}`] : []),
  ].join('\n');
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: background },
    { role: 'assistant', content: 'Understood. What do you need help with?' },
    ...history.slice(-size.turns).map((turn) => ({ ...turn, content: clip(turn.content, size.turn) })),
    { role: 'user', content: question },
  ];
}

/** The code blocks of an answer (``` fenced), or null when it has none. */
export function answerCode(text: string): string | null {
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)(?:```|$)/g)].map((match) => match[1]!.replace(/\s+$/, ''));
  const code = blocks.filter(Boolean).join('\n\n');
  return code || null;
}

/** Wrap text to a width, keeping existing line breaks and indentation. */
export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (line.length <= width) {
      out.push(line);
      continue;
    }
    const indent = line.match(/^\s*/)?.[0] ?? '';
    let current = '';
    for (const word of line.trim().split(/\s+/)) {
      if (current && indent.length + current.length + 1 + word.length > width) {
        out.push(indent + current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
      while (indent.length + current.length > width) {
        out.push(indent + current.slice(0, width - indent.length));
        current = current.slice(width - indent.length);
      }
    }
    if (current) out.push(indent + current);
  }
  return out;
}
