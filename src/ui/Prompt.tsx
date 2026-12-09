import { Box, Text } from 'ink';
import { useState } from 'react';
import { C } from './kit.js';
import { applyKey, Cursor, useKeys } from './util.js';

export interface Command {
  name: string;
  description: string;
  /** Needs text after the name, e.g. /search two sum */
  takesArgs?: boolean;
}

export const COMMANDS: Command[] = [
  { name: 'problems', description: 'Browse all problems' },
  { name: 'daily', description: "Open today's daily challenge" },
  { name: 'search', description: 'Search problems, e.g. /search two sum', takesArgs: true },
  { name: 'sheets', description: 'DSA sheets: Striver, NeetCode, Blind 75 and more' },
  { name: 'stats', description: 'Your streak, heatmap and solved count' },
  { name: 'lang', description: 'Choose your default language' },
  { name: 'editor', description: 'Set your editor, e.g. /editor vim', takesArgs: true },
  { name: 'github', description: 'Sync accepted solutions to a GitHub repo' },
  { name: 'ai', description: 'Local AI help: show or choose the model' },
  { name: 'update', description: 'Check for a new version and install it' },
  { name: 'login', description: 'Sign in with your LeetCode account' },
  { name: 'logout', description: 'Sign out and forget the saved session' },
  { name: 'help', description: 'Show commands and keys' },
  { name: 'quit', description: 'Exit LeetVibe' },
];

/**
 * The input box at the bottom of the home screen.
 * "/" opens the command menu; any other text is a problem search.
 */
export function Prompt({
  width,
  maxItems = 10,
  onCommand,
  onSearch,
}: {
  width: number;
  /** How many menu rows fit on screen */
  maxItems?: number;
  onCommand: (name: string, args: string) => void;
  onSearch: (text: string) => void;
}) {
  const [value, setValue] = useState('');
  const [cursor, setCursor] = useState(0);

  const menuOpen = value.startsWith('/') && !value.includes(' ');
  const matches = menuOpen
    ? COMMANDS.filter((command) => command.name.startsWith(value.slice(1).toLowerCase()))
    : [];
  const index = Math.min(cursor, matches.length - 1);
  const selected = matches[index];
  const start = Math.max(0, index - maxItems + 1);
  const visible = matches.slice(start, start + maxItems);

  const submitCommand = (name: string, args: string) => {
    setValue('');
    setCursor(0);
    onCommand(name, args);
  };

  useKeys((input, key) => {
    if (menuOpen && matches.length > 0) {
      if (key.upArrow) return setCursor((index - 1 + matches.length) % matches.length);
      if (key.downArrow) return setCursor((index + 1) % matches.length);
      if (key.tab && selected) return setValue(`/${selected.name} `);
      if (key.return && selected) {
        if (selected.takesArgs) return setValue(`/${selected.name} `);
        return submitCommand(selected.name, '');
      }
    }
    if (key.return) {
      const text = value.trim();
      if (!text) return;
      if (text.startsWith('/')) {
        const [name = '', ...rest] = text.slice(1).split(/\s+/);
        return submitCommand(name.toLowerCase(), rest.join(' '));
      }
      setValue('');
      return onSearch(text);
    }
    if (key.escape) {
      setValue('');
      return setCursor(0);
    }
    const next = applyKey(value, input, key);
    if (next !== value) {
      setValue(next);
      setCursor(0);
    }
  });

  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor={value ? C.accent : C.border} paddingX={1} width={width}>
        <Text>
          <Text color={C.accent} bold>
            ❯{' '}
          </Text>
          {value ? value : null}
          <Cursor />
          {value ? null : <Text color={C.faint}> Search problems or type / for commands</Text>}
        </Text>
      </Box>
      {menuOpen ? (
        <Box flexDirection="column" paddingLeft={1}>
          {matches.length === 0 ? <Text color={C.muted}> No such command</Text> : null}
          {visible.map((command) => {
            const active = command === selected;
            return (
              <Text key={command.name} backgroundColor={active ? C.select : undefined} wrap="truncate-end">
                <Text color={active ? C.accent : C.faint}>{active ? ' ❯ ' : '   '}</Text>
                <Text color={active ? C.accent : undefined} bold={active}>
                  {`/${command.name}`.padEnd(11)}
                </Text>
                <Text color={C.muted}>{command.description.padEnd(Math.max(0, width - 18))}</Text>
              </Text>
            );
          })}
        </Box>
      ) : null}
    </Box>
  );
}
