import { Box, Spacer, Text } from 'ink';
import { useApp } from './context.js';
import { C, Card, TitleBar } from './kit.js';
import { COMMANDS } from './Prompt.js';
import { Centered, Screen } from './Screen.js';
import { StatusLine } from './StatusLine.js';
import { useKeys, useTermSize } from './util.js';

const KEYS: Array<[string, string]> = [
  ['↑ ↓  j k', 'Move or scroll the statement'],
  ['enter', 'Open the selected problem'],
  ['/  d  s', 'Search / filter the problem list'],
  ['e', 'Edit code in the right pane (esc when done)'],
  ['o', 'Open the solution in your own editor'],
  ['r  ctrl+r', 'Run on LeetCode'],
  ['s', 'Submit to LeetCode (asks first)'],
  ['a', 'Ask a local AI model for help'],
  ['t', 'Edit the testcases used by Run'],
  ['g', 'Push your accepted solution to GitHub'],
  ['h', 'Your past submissions and their code'],
  ['tab', 'Switch Code / Result / Submissions / AI'],
  ['[  ]', 'Scroll the result'],
  ['drag', 'Select text with the mouse; it is copied when you let go'],
  ['esc', 'Go back'],
];

function Row({ name, what }: { name: string; what: string }) {
  return (
    <Text wrap="truncate-end">
      <Text color={C.accent} bold>
        {name.padEnd(11)}
      </Text>
      <Text color={C.muted}>{what}</Text>
    </Text>
  );
}

export function Help() {
  const { config, back } = useApp();
  const { cols } = useTermSize();
  useKeys(() => back());
  const wide = cols >= 96;
  return (
    <Screen>
      <TitleBar section="Help" />
      <Text> </Text>
      <Centered max={120}>
      <Box flexDirection={wide ? 'row' : 'column'} gap={wide ? 1 : 0}>
        <Card title="Commands" grow>
          {COMMANDS.map((command) => (
            <Row key={command.name} name={`/${command.name}`} what={command.description} />
          ))}
        </Card>
        <Card title="Keys" grow>
          {KEYS.map(([keys, what]) => (
            <Row key={keys} name={keys} what={what} />
          ))}
        </Card>
      </Box>
      <Text color={C.muted}> Solutions are saved in {config.workspace}</Text>
      </Centered>
      <Spacer />
      <Text color={C.faint}> Press any key to go back</Text>
      <StatusLine />
    </Screen>
  );
}
