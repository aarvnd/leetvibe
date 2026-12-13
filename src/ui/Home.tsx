import { Box, Spacer, Text, useApp as useInkApp } from 'ink';
import { useEffect, useState } from 'react';
import { detectAi } from '../ai/local.js';
import { getDaily, getStats, type Daily, type Stats } from '../api/queries.js';
import { currentStreak } from '../lib/heatmap.js';
import { updateNow } from '../lib/update.js';
import { jobs } from '../sync/jobs.js';
import { VERSION } from '../lib/version.js';
import { useApp } from './context.js';
import { C, Card, difficultyColor, Logo, LOGO_WIDTH, Pill } from './kit.js';
import { Heatmap } from './Heatmap.js';
import { Prompt } from './Prompt.js';
import { Centered, Screen } from './Screen.js';
import { StatusLine } from './StatusLine.js';
import { errorMessage, useTermSize } from './util.js';

export function Home() {
  const { client, user, config, setConfig, go, signOut } = useApp();
  const { exit } = useInkApp();
  const { cols, rows } = useTermSize();
  const width = Math.min(cols - 2, 120);
  const bigLogo = cols >= LOGO_WIDTH + 4 && rows >= 24;
  const wide = width >= 72;
  const avail = rows - 1;
  const header = bigLogo ? 7 : 2;
  // header + cards + prompt + notice + status line
  const base = header + (wide ? 5 : 13) + 3 + 2;

  const [daily, setDaily] = useState<Daily | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let alive = true;
    getDaily(client)
      .then((value) => alive && setDaily(value))
      .catch((error) => alive && setNotice(errorMessage(error)));
    setStats(null);
    if (user) {
      getStats(client, user.username)
        .then((value) => alive && setStats(value))
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [client, user]);

  const onCommand = (name: string, args: string) => {
    setNotice('');
    switch (name) {
      case 'problems':
        return go({ name: 'list' });
      case 'search':
        return go({ name: 'list', search: args || undefined });
      case 'daily':
        if (daily) return go({ name: 'problem', slug: daily.problem.slug });
        return setNotice('The daily challenge has not loaded yet. Try again in a moment.');
      case 'sheets':
        return go({ name: 'sheets' });
      case 'stats':
        if (!user) return setNotice('Sign in first: /login');
        return go({ name: 'stats' });
      case 'lang':
        return go({ name: 'lang' });
      case 'editor':
        if (!args) return setNotice(`Editor: ${config.editor || 'auto'}. Change it with /editor <command>`);
        setConfig({ ...config, editor: args === 'auto' ? '' : args });
        return setNotice(`Editor set to ${args}`);
      case 'github':
        if (args === 'on' || args === 'off') {
          if (!config.github) return setNotice('No repo connected yet. Type /github to connect one.');
          setConfig({ ...config, github: { ...config.github, auto: args === 'on' } });
          return setNotice(`GitHub auto-push is ${args}.`);
        }
        return go({ name: 'github', repo: args || undefined });
      case 'ai':
        setNotice('Looking for a local model…');
        void detectAi(args ? { ...config.ai, baseUrl: config.ai?.baseUrl ?? '', model: args } : config.ai).then((server) => {
          if (!server) {
            return setNotice('No local model is running. Start Ollama or LM Studio (or turn on Apple Intelligence on a Mac), then try /ai again.');
          }
          if (args && !server.models.includes(args)) {
            return setNotice(`${server.name} has no model "${args}". Available: ${server.models.join(', ')}`);
          }
          if (args) setConfig({ ...config, ai: { ...config.ai, baseUrl: config.ai?.baseUrl ?? '', model: args } });
          setNotice(
            `${server.name} · using ${server.model}` +
              (server.models.length > 1 ? ` · others: ${server.models.filter((m) => m !== server.model).join(', ')} (/ai <model> to switch)` : ''),
          );
        });
        return;
      case 'update':
        setNotice('Checking npm for a new version…');
        void updateNow().then((result) => {
          const manual = 'npm install -g leetvibe@latest';
          switch (result.kind) {
            case 'current':
              return setNotice(`You are on the latest version (v${VERSION}).`);
            case 'offline':
              return setNotice('Could not reach npm. Check your connection and try /update again.');
            case 'busy':
              return setNotice(`Already installing v${result.version}. Restart LeetVibe when it is done.`);
            case 'updated':
              return setNotice(`Updated to v${result.version}. Quit and start LeetVibe again to use it.`);
            case 'manual':
              return setNotice(`v${result.version} is out, but this copy was not installed with npm -g. Run: ${manual}`);
            case 'failed':
              return setNotice(`Could not install v${result.version}. Run it yourself: ${manual}`);
          }
        });
        return;
      case 'login':
        return go({ name: 'login' });
      case 'logout':
        signOut();
        return setNotice('Signed out. The saved session was removed.');
      case 'help':
        return go({ name: 'help' });
      case 'quit':
      case 'exit':
        if (!jobs.busy()) return exit();
        // Let a running push land first. A backfill stops here and continues next time.
        jobs.stopBackfill();
        setNotice('Finishing the GitHub push, then closing…');
        return void jobs.settle(10_000).then(() => exit());
      default:
        return setNotice(`Unknown command: /${name}. Type /help to see all commands.`);
    }
  };

  const streak = stats ? currentStreak(stats.calendar) : 0;
  const roomy = !wide || Math.floor(width / 4) >= 32;
  const showHeatmap = Boolean(user && stats) && avail - base - 11 >= 6;
  const used = base + (showHeatmap ? 11 : 0);
  const menuRows = Math.max(3, Math.min(10, avail - used));
  const topPad = Math.max(0, Math.floor((avail - used - 10) / 3));

  return (
    <Screen>
      <Box height={topPad} />
      <Box flexDirection="column" alignItems="center">
        {bigLogo ? (
          <>
            <Logo />
            <Text>
              <Text color={C.muted}>LeetCode in your terminal</Text>
              <Text color={C.faint}> · v{VERSION}</Text>
            </Text>
            <Text> </Text>
          </>
        ) : (
          <>
            <Text>
              <Pill color={C.accent}>LeetVibe</Pill>
              <Text color={C.muted}> LeetCode in your terminal</Text>
              <Text color={C.faint}> · v{VERSION}</Text>
            </Text>
            <Text> </Text>
          </>
        )}
      </Box>

      <Centered max={120}>
        <Box flexDirection={wide ? 'row' : 'column'} gap={wide ? 1 : 0}>
          <Card title={user ? 'Streak' : 'Account'} width={wide ? Math.max(20, Math.floor(width / 5)) : undefined} color={user ? C.accent : C.border}>
            {user ? (
              <>
                <Text>
                  <Text color={C.accent} bold>
                    {stats ? streak : '–'}
                  </Text>
                  <Text color={C.muted}> {streak === 1 ? 'day' : 'days'}</Text>
                </Text>
                <Text color={C.muted} wrap="truncate-end">
                  {stats ? `${stats.totalActiveDays} active days` : 'loading…'}
                </Text>
              </>
            ) : (
              <>
                <Text>Not signed in</Text>
                <Text color={C.muted}>
                  type <Text color={C.accent}>/login</Text>
                </Text>
              </>
            )}
          </Card>

          <Card title="Solved" width={wide ? Math.max(27, Math.floor(width / 4)) : undefined}>
            {user && stats ? (
              <>
                <Text>
                  <Text color={C.ok} bold>
                    {stats.solved.All}
                  </Text>
                  <Text color={C.muted}> / {stats.total.All}</Text>
                </Text>
                <Text wrap="truncate-end">
                  <Text color={C.easy}>{roomy ? 'Easy' : 'E'} {stats.solved.Easy}</Text>
                  <Text color={C.faint}> · </Text>
                  <Text color={C.medium}>{roomy ? 'Med' : 'M'} {stats.solved.Medium}</Text>
                  <Text color={C.faint}> · </Text>
                  <Text color={C.hard}>{roomy ? 'Hard' : 'H'} {stats.solved.Hard}</Text>
                </Text>
              </>
            ) : (
              <>
                <Text color={C.muted}>{user ? 'loading…' : '–'}</Text>
                <Text color={C.faint}>{user ? ' ' : 'sign in to track'}</Text>
              </>
            )}
          </Card>

          <Card title="Daily challenge" grow>
            {daily ? (
              <>
                <Text wrap="truncate-end" bold>
                  {daily.problem.id}. {daily.problem.title}
                </Text>
                <Text wrap="truncate-end">
                  <Text color={difficultyColor(daily.problem.difficulty)}>{daily.problem.difficulty}</Text>
                  <Text color={C.faint}> · </Text>
                  {daily.done ? <Text color={C.ok}>✔ done</Text> : <Text color={C.muted}>/daily to open</Text>}
                </Text>
              </>
            ) : (
              <>
                <Text color={C.muted}>loading…</Text>
                <Text> </Text>
              </>
            )}
          </Card>
        </Box>

        {showHeatmap && stats ? (
          <Card title="Submissions in the past year">
            <Heatmap calendar={stats.calendar} width={width - 4} />
          </Card>
        ) : null}

        <Prompt
          width={width}
          maxItems={menuRows}
          onCommand={onCommand}
          onSearch={(text) => go({ name: 'list', search: text })}
        />
        {notice ? <Text color={C.medium}> {notice}</Text> : null}
      </Centered>
      <Spacer />
      <StatusLine />
    </Screen>
  );
}
