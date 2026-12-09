import { Box, Text } from 'ink';
import { buildGrid, level } from '../lib/heatmap.js';
import { C } from './kit.js';

const LEVEL_COLORS = ['#2A3038', '#0E4429', '#006D32', '#26A641', '#39D353'];
const WEEKDAYS = ['    ', 'Mon ', '    ', 'Wed ', '    ', 'Fri ', '    '];

function monthRow(months: string[]): string {
  const cells = new Array<string>(months.length * 2).fill(' ');
  let free = 0;
  months.forEach((month, week) => {
    const at = week * 2;
    if (!month || at < free || at + month.length > cells.length) return;
    for (let i = 0; i < month.length; i++) cells[at + i] = month[i]!;
    free = at + month.length + 1;
  });
  return cells.join('');
}

/** GitHub-style submission calendar. Shows as many weeks (up to a year) as fit in `width`. */
export function Heatmap({ calendar, width }: { calendar: Record<string, number>; width: number }) {
  const weeks = Math.max(8, Math.min(53, Math.floor((width - 4) / 2)));
  const grid = buildGrid(calendar, weeks);
  return (
    <Box flexDirection="column">
      <Text color={C.muted}>
        {'    '}
        {monthRow(grid.months)}
      </Text>
      {grid.rows.map((row, weekday) => (
        <Text key={weekday}>
          <Text color={C.muted}>{WEEKDAYS[weekday]}</Text>
          {row.map((count, week) =>
            count == null ? (
              <Text key={week}>{'  '}</Text>
            ) : (
              <Text key={week} color={LEVEL_COLORS[level(count)]}>
                {'■ '}
              </Text>
            ),
          )}
        </Text>
      ))}
      <Text color={C.muted}>
        {'    '}Less{' '}
        {LEVEL_COLORS.map((color) => (
          <Text key={color} color={color}>
            {'■ '}
          </Text>
        ))}
        More
      </Text>
    </Box>
  );
}
