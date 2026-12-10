import { Box, Text } from 'ink';
import { serverPlace, type AiServer } from '../ai/local.js';
import { PRESETS, wrapText } from '../ai/prompts.js';
import { C } from './kit.js';
import { Cursor, Spinner } from './util.js';

export interface AiTurn {
  role: 'user' | 'assistant';
  /** What is shown; presets show their short label instead of the full question */
  text: string;
}

/** Chat with a local model about the open problem. */
export function AiPane({
  server,
  turns,
  streaming,
  input,
  focused,
  height,
  width,
  back = 0,
}: {
  /** undefined = still looking, null = none found */
  server: AiServer | null | undefined;
  turns: AiTurn[];
  /** Text of the answer being written, or null */
  streaming: string | null;
  input: string;
  focused: boolean;
  height: number;
  /** Lines scrolled up from the end */
  back?: number;
  width: number;
}) {
  if (server === undefined) {
    return (
      <Box height={height}>
        <Spinner label="Looking for a local model…" />
      </Box>
    );
  }
  if (server === null) {
    return (
      <Box flexDirection="column" height={height}>
        <Text color={C.medium}>No local model is running.</Text>
        <Text> </Text>
        <Text color={C.muted} wrap="wrap">
          LeetVibe can ask an LLM on your own machine for hints, explanations and code review. Nothing
          leaves your computer.
        </Text>
        <Text> </Text>
        {process.platform === 'darwin' && process.arch === 'arm64' && (
          <Text color={C.muted} wrap="wrap">
            On this Mac you can also turn on Apple Intelligence in System Settings; LeetVibe then uses the
            model built into macOS and you install nothing.
          </Text>
        )}
        {process.platform === 'darwin' && process.arch === 'arm64' && <Text> </Text>}
        <Text wrap="wrap">
          1. Install <Text color={C.accent}>Ollama</Text> (ollama.com) or <Text color={C.accent}>LM Studio</Text>
        </Text>
        <Text wrap="wrap">2. Download a model and start the server</Text>
        <Text wrap="wrap">
          3. Press <Text color={C.accent} bold>a</Text> here again
        </Text>
      </Box>
    );
  }

  const lines: Array<{ text: string; color?: string }> = [];
  const all: AiTurn[] = streaming == null ? turns : [...turns, { role: 'assistant', text: streaming || '…' }];
  for (const turn of all) {
    if (lines.length > 0) lines.push({ text: '' });
    if (turn.role === 'user') {
      for (const line of wrapText(`❯ ${turn.text}`, width)) lines.push({ text: line, color: C.accent });
    } else {
      for (const line of wrapText(turn.text, width)) lines.push({ text: line });
    }
  }
  const room = Math.max(1, height - 3);
  // `back` = lines scrolled up from the newest one
  const end = Math.max(Math.min(room, lines.length), lines.length - back);
  const shown = lines.slice(Math.max(0, end - room), end);

  return (
    <Box flexDirection="column" height={height}>
      <Text color={C.faint} wrap="truncate-end">
        {server.name} · {server.model} · {serverPlace(server.baseUrl)}
        {end < lines.length ? ` · ${lines.length - end} more lines below` : ''}
      </Text>
      <Box flexDirection="column" height={room}>
        {shown.length === 0 ? (
          <Text color={C.muted} wrap="wrap">
            Ask anything about this problem, or pick a quick action below.
          </Text>
        ) : (
          shown.map((line, index) => (
            <Text key={index} color={line.color} wrap="truncate-end">
              {line.text || ' '}
            </Text>
          ))
        )}
      </Box>
      <Text wrap="truncate-end">
        {PRESETS.map((preset) => (
          <Text key={preset.key}>
            <Text color={C.accent} bold>
              {preset.key}
            </Text>
            <Text color={C.muted}> {preset.label}  </Text>
          </Text>
        ))}
      </Text>
      <Text wrap="truncate-end">
        <Text color={focused ? C.accent : C.faint} bold>
          ❯{' '}
        </Text>
        {input}
        {focused && streaming == null ? <Cursor /> : null}
        {!input && streaming == null ? <Text color={C.faint}> type a question</Text> : null}
        {streaming != null ? <Text color={C.faint}> answering… esc to stop</Text> : null}
      </Text>
    </Box>
  );
}
