import { Box, Spacer, Text } from 'ink';
import { useEffect, useState } from 'react';
import { getStats, type Difficulty, type Stats as StatsData } from '../api/queries.js';
import { currentStreak, longestStreak } from '../lib/heatmap.js';
import { useApp } from './context.js';
import { Bar, C, Card, difficultyColor, Keys, TitleBar } from './kit.js';
import { Heatmap } from './Heatmap.js';
import { Centered, Screen } from './Screen.js';
import { StatusLine } from './StatusLine.js';
import { errorMessage, Spinner, useKeys, useTermSize } from './util.js';

function Big({ value, unit, color }: { value: number; unit: string; color: string }) {
  return (
    <Text>
      <Text color={color} bold>
        {value}
      </Text>
      <Text color={C.muted}> {unit}</Text>
    </Text>
  );
}

function Progress({ name, solved, total, width }: { name: Difficulty; solved: number; total: number; width: number }) {
  const percent = total > 0 ? (solved / total) * 100 : 0;
  return (
    <Text wrap="truncate-end">
      <Text color={difficultyColor(name)}>{name.padEnd(7)}</Text>
      <Bar value={solved} total={total} width={width} color={difficultyColor(name)} />
      <Text bold> {String(solved).padStart(4)}</Text>
      <Text color={C.muted}>
        {' '}
        / {String(total).padEnd(5)} {percent.toFixed(1).padStart(5)}%
      </Text>
    </Text>
  );
}

function Message({ children, color }: { children: string; color?: string }) {
  return (
    <Box flexDirection="column">
      <TitleBar section="Stats" />
      <Text> </Text>
      <Text color={color}> {children}</Text>
      <Keys items={[['esc', 'back']]} />
    </Box>
  );
}

export function Stats() {
  const { client, user, back } = useApp();
  const { cols } = useTermSize();
  const [stats, setStats] = useState<StatsData | null>(null);
  const [error, setError] = useState('');

  useKeys((input, key) => {
    if (key.escape || input === 'q') back();
  });

  useEffect(() => {
    if (!user) return;
    let alive = true;
    getStats(client, user.username)
      .then((value) => alive && setStats(value))
      .catch((cause) => alive && setError(errorMessage(cause)));
    return () => {
      alive = false;
    };
  }, [client, user]);

  if (!user) return <Message>Sign in to see your stats: go back and type /login</Message>;
  if (error) return <Message color={C.bad}>{error}</Message>;
  if (!stats) return <Spinner label="Loading your stats…" />;

  const width = Math.min(cols - 2, 120);
  const streak = currentStreak(stats.calendar);
  const longest = Math.max(stats.maxStreak, longestStreak(stats.calendar));
  const cardWidth = Math.floor((width - 3) / 4);
  const barWidth = Math.max(10, Math.min(70, width - 34));

  return (
    <Screen>
      <TitleBar section="Stats" info={user.username} />
      <Text> </Text>
      <Centered max={120}>
        <Box gap={1}>
          <Card title="Current streak" width={cardWidth} color={C.accent}>
            <Big value={streak} unit={streak === 1 ? 'day' : 'days'} color={C.accent} />
          </Card>
          <Card title="Longest streak" width={cardWidth}>
            <Big value={longest} unit="days" color={C.purple} />
          </Card>
          <Card title="Active days" width={cardWidth}>
            <Big value={stats.totalActiveDays} unit="this year" color={C.blue} />
          </Card>
          <Card title="Solved" grow>
            <Big value={stats.solved.All} unit={`/ ${stats.total.All}`} color={C.ok} />
          </Card>
        </Box>
        <Card title="Submissions in the past year">
          <Heatmap calendar={stats.calendar} width={width - 4} />
        </Card>
        <Card title="Progress">
          <Progress name="Easy" solved={stats.solved.Easy} total={stats.total.Easy} width={barWidth} />
          <Progress name="Medium" solved={stats.solved.Medium} total={stats.total.Medium} width={barWidth} />
          <Progress name="Hard" solved={stats.solved.Hard} total={stats.total.Hard} width={barWidth} />
        </Card>
      </Centered>
      <Spacer />
      <Keys items={[['esc', 'back']]} />
      <StatusLine />
    </Screen>
  );
}
