import { Box, Spacer, Text } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { planBackfill, type BackfillPlan } from '../sync/backfill.js';
import { githubClientId, openBrowser, startDeviceLogin, waitForDeviceLogin } from '../sync/device.js';
import { secretsPlace } from '../auth/store.js';
import { connectWithGit, connectWithToken, disconnect } from '../sync/index.js';
import { jobs, useSyncJobs } from '../sync/jobs.js';
import { parseRepo } from '../sync/layout.js';
import { useApp } from './context.js';
import { C, Card, Keys, TitleBar } from './kit.js';
import { Menu } from './Menu.js';
import { Centered, Screen } from './Screen.js';
import { StatusLine } from './StatusLine.js';
import { applyKey, Cursor, errorMessage, Spinner, useKeys } from './util.js';

type Step = 'menu' | 'repo' | 'method' | 'browser' | 'token' | 'working' | 'confirm';

function Field({
  label,
  hint,
  secret,
  onSubmit,
  onCancel,
}: {
  label: string;
  hint: string;
  secret?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState('');
  useKeys((input, key) => {
    if (key.escape) return onCancel();
    if (key.return) {
      if (value.trim()) onSubmit(value.trim());
      return;
    }
    setValue(applyKey(value, input, key).replace(/\s/g, ''));
  });
  const shown = secret && value ? `${'•'.repeat(Math.min(value.length, 24))} ${value.length} characters` : value;
  return (
    <Box flexDirection="column">
      <Text color={C.muted} wrap="wrap">
        {' '}
        {hint}
      </Text>
      <Text> </Text>
      <Text>
        {' '}
        <Text color={C.accent} bold>
          {label}
        </Text>
        <Text color={C.faint}> ❯ </Text>
        {shown}
        <Cursor />
      </Text>
    </Box>
  );
}

export function GitHub({ repo: initialRepo }: { repo?: string }) {
  const { client, user, config, setConfig, back } = useApp();
  const github = config.github;
  const [step, setStep] = useState<Step>(initialRepo ? 'working' : 'menu');
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pendingRepo, setPendingRepo] = useState('');
  const [plan, setPlan] = useState<BackfillPlan | null>(null);
  const sync = useSyncJobs();
  const running = sync.backfill;
  const result = sync.backfillResult;
  const cancelled = useRef(false);
  const [code, setCode] = useState<{ userCode: string; url: string } | null>(null);
  const started = useRef(false);

  const fail = (error: unknown) => {
    setMessage({ text: errorMessage(error), bad: true });
    setStep('menu');
  };

  const connect = async (input: string) => {
    if (!parseRepo(input)) {
      setMessage({ text: `"${input}" is not a GitHub repo. Use owner/name.`, bad: true });
      return setStep('menu');
    }
    setMessage(null);
    setLabel('Trying git on this machine…');
    setStep('working');
    try {
      const found = await connectWithGit(input);
      if (found) {
        jobs.reset();
        setConfig({ ...config, github: found });
        setMessage({ text: `Connected ${found.repo} with git (${found.remote}).` });
        return setStep('menu');
      }
      setPendingRepo(input);
      setMessage({ text: 'git on this machine cannot push to that repo, so sign in to GitHub.' });
      setStep('method');
    } catch (error) {
      fail(error);
    }
  };

  const useToken = async (token: string) => {
    setLabel('Checking the token with GitHub…');
    setStep('working');
    try {
      const found = await connectWithToken(pendingRepo || github?.repo || '', token);
      jobs.reset();
      setConfig({ ...config, github: found });
      setMessage({ text: `Connected ${found.repo} (access saved in ${secretsPlace()}).` });
      setStep('menu');
    } catch (error) {
      fail(error);
    }
  };

  const signInWithBrowser = async () => {
    const clientId = githubClientId();
    if (!clientId) {
      setMessage({ text: 'Browser sign-in is not set up in this build yet. Paste a token instead.', bad: true });
      return setStep('token');
    }
    cancelled.current = false;
    setMessage(null);
    setLabel('Asking GitHub for a sign-in code…');
    setStep('working');
    try {
      const login = await startDeviceLogin(clientId);
      setCode({ userCode: login.userCode, url: login.url });
      setStep('browser');
      openBrowser(login.url);
      const token = await waitForDeviceLogin(clientId, login, { isCancelled: () => cancelled.current });
      await useToken(token);
    } catch (error) {
      if (cancelled.current) return;
      fail(error);
    }
  };

  const prepareBackfill = async () => {
    if (!github) return;
    setLabel('Comparing your solved problems with the repo…');
    setStep('working');
    try {
      const next = await planBackfill(client, jobs.backendFor(github));
      setPlan(next);
      setStep('confirm');
    } catch (error) {
      fail(error);
    }
  };

  /** Starts it in the background (sync/jobs.ts) and returns to the menu straight away. */
  const backfill = () => {
    if (!github || !plan || plan.todo.length === 0) return setStep('menu');
    jobs.startBackfill(client, github, plan.todo);
    setMessage({ text: 'Backfill is running in the background. You can leave this screen.' });
    setStep('menu');
  };

  useEffect(() => {
    if (initialRepo && !started.current) {
      started.current = true;
      void connect(initialRepo);
    }
  }, []);

  useKeys((input, key) => {
    if (step === 'browser') {
      if (key.escape) {
        cancelled.current = true;
        setStep('menu');
      } else if (key.return && code) openBrowser(code.url);
    } else if (step === 'confirm') {
      if (input === 'y' || input === 'Y') backfill();
      else setStep('menu');
    }
  });

  const items = github
    ? [
        { label: github.auto ? 'Turn auto-push off' : 'Turn auto-push on', hint: 'push when a submission is accepted' },
        running
          ? {
              label: running.stopping ? 'Backfill is stopping…' : 'Stop the backfill',
              hint: `running in the background · ${running.done} of ${running.total}`,
            }
          : { label: 'Backfill old solutions', hint: 'copy your past accepted solutions into the repo' },
        { label: 'Use a different repo' },
        { label: 'Sign in to GitHub again', hint: 'in the browser, or with a token' },
        { label: 'Disconnect' },
        { label: 'Back' },
      ]
    : [{ label: 'Connect a repo', hint: 'owner/name or a GitHub URL' }, { label: 'Back' }];

  const onSelect = (index: number) => {
    setMessage(null);
    if (!github) return index === 0 ? setStep('repo') : back();
    switch (index) {
      case 0:
        return setConfig({ ...config, github: { ...github, auto: !github.auto } });
      case 1:
        if (running) return jobs.stopBackfill();
        if (!user) return setMessage({ text: 'Sign in to LeetCode first: /login', bad: true });
        jobs.clearBackfillResult();
        return void prepareBackfill();
      case 2:
        return setStep('repo');
      case 3:
        setPendingRepo(github.repo);
        return setStep('method');
      case 4: {
        disconnect(github);
        jobs.reset();
        const { github: _removed, ...rest } = config;
        setConfig(rest);
        return setMessage({ text: 'Disconnected: token and local copy removed. To revoke the access itself: github.com/settings/applications' });
      }
      default:
        return back();
    }
  };

  const minutes = plan ? Math.max(1, Math.round(plan.todo.length / 60)) : 0;

  return (
    <Screen>
      <TitleBar section="GitHub sync" />
      <Text> </Text>
      <Centered max={100}>
        <Card title="Repository" color={github ? C.ok : C.border}>
          {github ? (
            <>
              <Text>
                <Text color={C.ok}>● </Text>
                <Text bold>{github.repo}</Text>
                <Text color={C.muted}> · branch {github.branch}</Text>
              </Text>
              <Text color={C.muted}>
                {github.mode === 'git' ? 'Pushes with git on this machine' : 'Pushes with a saved GitHub token'} ·
                auto-push{' '}
                <Text color={github.auto ? C.ok : C.medium} bold>
                  {github.auto ? 'on' : 'off'}
                </Text>
              </Text>
            </>
          ) : (
            <>
              <Text>
                <Text color={C.faint}>● </Text>Not connected
              </Text>
              <Text color={C.muted} wrap="wrap">
                Accepted solutions are saved as {'<number>-<slug>/<slug>.<ext>'} with a README, one commit each.
              </Text>
            </>
          )}
        </Card>
        <Text> </Text>
        {step === 'menu' ? <Menu items={items} onSelect={onSelect} onCancel={back} /> : null}
        {step === 'repo' ? (
          <Field
            label="Repo"
            hint="Which repo should solutions go to? Create it on GitHub first if it does not exist."
            onSubmit={(value) => void connect(value)}
            onCancel={() => setStep('menu')}
          />
        ) : null}
        {step === 'method' ? (
          <Menu
            items={[
              { label: 'Paste a token', hint: 'safest: access to this one repo only' },
              { label: 'Sign in with GitHub in the browser', hint: 'easier, but grants access to ALL your repos' },
              { label: 'Cancel' },
            ]}
            onSelect={(index) =>
              index === 0 ? setStep('token') : index === 1 ? void signInWithBrowser() : setStep('menu')
            }
            onCancel={() => setStep('menu')}
          />
        ) : null}
        {step === 'browser' && code ? (
          <Box flexDirection="column">
            <Text>
              {' '}
              Enter this code on GitHub: <Text color={C.accent} bold>{code.userCode}</Text>
            </Text>
            <Text color={C.muted}> {code.url} (opened in your browser · enter opens it again)</Text>
            <Text> </Text>
            <Spinner label="Waiting for you to approve on GitHub…" />
            <Text color={C.muted}> esc to cancel</Text>
          </Box>
        ) : null}
        {step === 'token' ? (
          <Field
            label="Token"
            secret
            hint="Create a fine-grained token at github.com/settings/tokens with access to only this repo and Contents: Read and write. It is stored in your keychain on macOS, in a private file elsewhere."
            onSubmit={(value) => void useToken(value)}
            onCancel={() => setStep('menu')}
          />
        ) : null}
        {step === 'working' ? <Spinner label={label} /> : null}
        {step === 'confirm' && plan ? (
          <Box flexDirection="column">
            <Text>
              {' '}
              <Text bold>{plan.todo.length}</Text> solved problems are not in the repo yet
              <Text color={C.muted}> ({plan.present} already there)</Text>
            </Text>
            {plan.todo.length > 0 ? (
              <>
                <Text color={C.muted} wrap="wrap">
                  {' '}
                  This reads them from LeetCode a few at a time (about {minutes} min) and makes one commit per
                  problem. It runs in the background: you can go back and keep solving, and stop it from here.
                </Text>
                <Text> </Text>
                <Text>
                  {' '}
                  <Text color={C.medium} bold>
                    Start the backfill?
                  </Text>
                  <Text color={C.accent} bold>
                    {'  '}y
                  </Text>
                  <Text color={C.muted}> yes · any other key cancels</Text>
                </Text>
              </>
            ) : (
              <Text color={C.muted}> Nothing to do. Press any key.</Text>
            )}
          </Box>
        ) : null}
        {step === 'menu' && running ? (
          <Box marginTop={1}>
            <Spinner
              label={`Backfill ${running.done} of ${running.total} · ${running.note || running.current}`}
            />
          </Box>
        ) : null}
        {step === 'menu' && !running && result ? (
          <Box flexDirection="column" marginTop={1}>
            <Text>
              {' '}
              Last backfill:{' '}
              <Text color={C.ok} bold>
                {result.pushed}
              </Text>{' '}
              solutions pushed{result.stopped ? <Text color={C.medium}> · stopped early</Text> : null}
              {result.failed.length > 0 ? <Text color={C.bad}> · {result.failed.length} failed</Text> : null}
            </Text>
            {result.failed.slice(0, 5).map((failure) => (
              <Text key={failure.title} color={C.muted} wrap="truncate-end">
                {'   '}
                {failure.title}: {failure.error}
              </Text>
            ))}
          </Box>
        ) : null}
        {step === 'menu' && !message && sync.last?.bad && !running ? (
          <Box marginTop={1}>
            <Text color={C.bad} wrap="wrap">
              {' '}
              {sync.last.text}
            </Text>
          </Box>
        ) : null}
        {message ? (
          <Box marginTop={1}>
            <Text color={message.bad ? C.bad : C.ok} wrap="wrap">
              {' '}
              {message.text}
            </Text>
          </Box>
        ) : null}
      </Centered>
      <Spacer />
      <Keys
        items={[
          ['↑↓', 'move'],
          ['enter', 'choose'],
          ['esc', 'back'],
        ]}
      />
      <StatusLine />
    </Screen>
  );
}
