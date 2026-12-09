import { Box, Text } from 'ink';
import { useEffect, useMemo, useRef, useState } from 'react';
import { browserLogin, findLoginBrowsers, LoginCancelled, type LoginBrowser } from '../auth/browserLogin.js';
import { detectSession, verifySession } from '../auth/detect.js';
import type { Session } from '../auth/store.js';
import { useApp } from './context.js';
import { C, Keys, TitleBar } from './kit.js';
import { Menu } from './Menu.js';
import { Screen } from './Screen.js';
import { applyKey, Cursor, errorMessage, Spinner, useKeys } from './util.js';
import { secretsPlace } from '../auth/store.js';

type Step = 'menu' | 'detecting' | 'browser' | 'session' | 'csrf' | 'verifying';

const isMac = process.platform === 'darwin';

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

/** Shown while the sign-in window is open: esc closes that window. */
function BrowserWait({ name, reading, onCancel }: { name: string; reading: boolean; onCancel: () => void }) {
  useKeys((_input, key) => {
    if (key.escape) onCancel();
  });
  if (reading) return <Spinner label="Window closed. Checking with LeetCode…" />;
  return (
    <Box flexDirection="column">
      <Spinner label={`Waiting for you in the ${name} window that just opened…`} />
      <Text> </Text>
      <Box paddingX={1} flexDirection="column">
        <Text>
          <Text color={C.accent} bold>1 </Text>Sign in to LeetCode there, any way you like (Google and GitHub work).
        </Text>
        <Text>
          <Text color={C.accent} bold>2 </Text>When you see your LeetCode home page, <Text bold>close that window</Text>.
        </Text>
        <Text> </Text>
        <Text color={C.muted}>
          It is a fresh window, separate from your normal browser. LeetVibe reads the session after you close it.
        </Text>
      </Box>
      <Text> </Text>
      <Keys items={[['esc', 'cancel']]} />
    </Box>
  );
}

export function Login() {
  const { signIn, back } = useApp();
  const loginBrowsers = useMemo(findLoginBrowsers, []);
  const [loginBrowser, setLoginBrowser] = useState<LoginBrowser | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => () => abort.current?.abort(), []);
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
      setError(
        isMac
          ? 'No signed-in LeetCode session was found in your browsers. Sign in at leetcode.com first, or use another way below.'
          : 'No signed-in LeetCode session was found in Firefox. Use the browser window sign-in, or paste the cookies.',
      );
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setStep('menu');
  };

  const viaBrowser = async (loginBrowser: LoginBrowser) => {
    setLoginBrowser(loginBrowser);
    setError('');
    setReading(false);
    setStep('browser');
    const controller = new AbortController();
    abort.current = controller;
    try {
      const found = await browserLogin({ browser: loginBrowser, verify: verifySession,
        signal: controller.signal,
        onReading: () => setReading(true),
      });
      return signIn(found.session, found.user);
    } catch (cause) {
      if (!(cause instanceof LoginCancelled)) setError(errorMessage(cause));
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

  const paste = () => {
    setError('');
    setStep('session');
  };
  // One entry for every installed browser, so the person picks the one they like.
  const windowSignIn = loginBrowsers.map((choice) => ({
    label: `Sign in in a ${choice.name} window`,
    hint: 'sign in there, then close it',
    run: () => void viaBrowser(choice),
  }));
  const findSession = {
    label: isMac ? 'Find my browser session' : 'Find my Firefox session',
    hint: isMac ? 'if macOS asks, click Allow, not Always Allow' : 'if you are signed in to LeetCode in Firefox',
    run: () => void detect(),
  };
  // macOS can read the session of the browser you already use, so that comes first there.
  const actions: Array<{ label: string; hint?: string; run: () => void }> = [
    ...(isMac ? [findSession, ...windowSignIn] : [...windowSignIn, findSession]),
    { label: 'Paste cookies manually', run: paste },
    { label: 'Continue without signing in', hint: 'browse and read only', run: back },
  ];

  return (
    <Screen>
      <TitleBar section="Sign in" />
      <Text> </Text>
      <Box paddingX={1}>
        <Text color={C.muted}>
          Sign in with your LeetCode account. Your session is stored in {secretsPlace()} and only ever sent to
          leetcode.com.
        </Text>
      </Box>
      <Text> </Text>
      {step === 'menu' ? (
        <Menu
          items={actions.map(({ label, hint }) => ({ label, hint }))}
          onSelect={(index) => actions[index]?.run()}
          onCancel={back}
        />
      ) : null}
      {step === 'detecting' ? (
        <Spinner label={browser ? `Checking ${browser}…` : 'Looking for browsers…'} />
      ) : null}
      {step === 'browser' && loginBrowser ? (
        <BrowserWait name={loginBrowser.name} reading={reading} onCancel={() => abort.current?.abort()} />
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
