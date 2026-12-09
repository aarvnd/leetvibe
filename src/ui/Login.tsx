import { Box, Text } from 'ink';
import { useState } from 'react';
import { detectSession, verifySession } from '../auth/detect.js';
import type { Session } from '../auth/store.js';
import { useApp } from './context.js';
import { C, Keys, TitleBar } from './kit.js';
import { Menu } from './Menu.js';
import { Screen } from './Screen.js';
import { applyKey, Cursor, errorMessage, Spinner, useKeys } from './util.js';
import { secretsPlace } from '../auth/store.js';

type Step = 'menu' | 'detecting' | 'session' | 'csrf' | 'verifying';

function PasteField({
  label,
  onSubmit,
  onCancel,
}: {
  label: string;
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
  // Never echo a cookie: someone may be looking at the screen or recording it.
  const shown = value ? `${'•'.repeat(Math.min(value.length, 24))} ${value.length} characters` : '';
  return (
    <Text>
      {' '}
      <Text color={C.accent} bold>
        {label}
      </Text>
      <Text color={C.faint}> ❯ </Text>
      {shown}
      <Cursor />
      {value ? <Text color={C.muted}> {value.length} characters</Text> : null}
    </Text>
  );
}

export function Login() {
  const { signIn, back } = useApp();
  const [step, setStep] = useState<Step>('menu');
  const [browser, setBrowser] = useState('');
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');

  const detect = async () => {
    setError('');
    setStep('detecting');
    try {
      const found = await detectSession(setBrowser);
      if (found) return signIn(found.session, found.user);
      setError('No signed-in LeetCode session was found in your browsers. Sign in at leetcode.com first, or paste the cookies.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setStep('menu');
  };

  const verify = async (session: Session) => {
    setError('');
    setStep('verifying');
    try {
      const user = await verifySession(session);
      if (user) return signIn(session, user);
      setError('LeetCode did not accept those cookies. Copy them again from a signed-in tab.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setStep('menu');
  };

  return (
    <Screen>
      <TitleBar section="Sign in" />
      <Text> </Text>
      <Box paddingX={1}>
        <Text color={C.muted}>
          LeetVibe uses the session of a browser where you are already signed in. It is stored in{' '}
          {secretsPlace()} and only ever sent to leetcode.com.
        </Text>
      </Box>
      <Text> </Text>
      {step === 'menu' ? (
        <Menu
          items={[
            { label: 'Find my browser session', hint: 'if macOS asks, click Allow, not Always Allow' },
            { label: 'Paste cookies manually' },
            { label: 'Continue without signing in', hint: 'browse and read only' },
          ]}
          onSelect={(index) => {
            if (index === 0) void detect();
            else if (index === 1) {
              setError('');
              setStep('session');
            } else back();
          }}
          onCancel={back}
        />
      ) : null}
      {step === 'detecting' ? (
        <Spinner label={browser ? `Checking ${browser}…` : 'Looking for browsers…'} />
      ) : null}
      {step === 'session' || step === 'csrf' ? (
        <Box flexDirection="column">
          <Text color={C.muted}>
            {' '}In your browser: open leetcode.com → DevTools → Application → Cookies → leetcode.com
          </Text>
          <Text> </Text>
          {step === 'session' ? (
            <PasteField
              key="session"
              label="LEETCODE_SESSION"
              onCancel={() => setStep('menu')}
              onSubmit={(value) => {
                setPasted(value);
                setStep('csrf');
              }}
            />
          ) : (
            <PasteField
              key="csrf"
              label="csrftoken"
              onCancel={() => setStep('menu')}
              onSubmit={(value) => void verify({ session: pasted, csrf: value })}
            />
          )}
          <Text> </Text>
          <Keys
            items={[
              ['enter', 'continue'],
              ['esc', 'cancel'],
            ]}
          />
        </Box>
      ) : null}
      {step === 'verifying' ? <Spinner label="Checking with LeetCode…" /> : null}
      {error ? (
        <Box paddingX={1} marginTop={1}>
          <Text color={C.bad}>{error}</Text>
        </Box>
      ) : null}
    </Screen>
  );
}
