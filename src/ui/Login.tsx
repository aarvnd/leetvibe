import { Box, Text } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { ConnectCancelled, EDGE_INSTALL_URL, INSTALL_URL, startConnect } from '../auth/connect.js';
import { detectSession, verifySession } from '../auth/detect.js';
import { parsePasted } from '../auth/paste.js';
import type { Session } from '../auth/store.js';
import { openBrowser } from '../lib/open.js';
import { useApp } from './context.js';
import { C, Keys, TitleBar } from './kit.js';
import { Menu } from './Menu.js';
import { Screen } from './Screen.js';
import { applyKey, Cursor, errorMessage, Spinner, useKeys } from './util.js';
import { secretsPlace } from '../auth/store.js';

type Step = 'menu' | 'detecting' | 'connect' | 'session' | 'csrf' | 'verifying';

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
  const lastInput = useRef(0);
  useKeys((input, key) => {
    if (key.escape) return onCancel();
    if (key.return) {
      // A line break inside pasted text arrives right after other characters: that is not "enter".
      if (Date.now() - lastInput.current < 80) return;
      if (value.trim()) onSubmit(value.trim());
      return;
    }
    lastInput.current = Date.now();
    // Long pasted text arrives in several pieces before the screen redraws: build on the latest value.
    setValue((current) => applyKey(current, input, key).replace(/\s/g, ''));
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

/** Shown while the browser extension is asked: the code here must match the one in its box. */
function ConnectWait({ code, url, onCancel }: { code: string; url: string; onCancel: () => void }) {
  useKeys((_input, key) => {
    if (key.escape) onCancel();
    else if (key.return && url) openBrowser(url);
  });
  if (!code) return <Spinner label="Starting…" />;
  return (
    <Box flexDirection="column">
      <Spinner label="Waiting for you in your browser…" />
      <Text> </Text>
      <Box paddingX={1} flexDirection="column">
        <Text>
          Code{'  '}
          <Text color={C.accent} bold>
            {code.split('').join(' ')}
          </Text>
        </Text>
        <Text> </Text>
        <Text>
          <Text color={C.accent} bold>1 </Text>A page opened in your browser. The LeetVibe Connect box shows a code.
        </Text>
        <Text>
          <Text color={C.accent} bold>2 </Text>If it is the same code as above, click <Text bold>Connect</Text>.
        </Text>
        <Text> </Text>
        <Text color={C.muted}>No page? Open {url} yourself. First time: the page helps you add the extension.</Text>
        <Text color={C.muted}>Extension: {INSTALL_URL}</Text>
        <Text color={C.muted}>In Edge: {EDGE_INSTALL_URL}</Text>
      </Box>
      <Text> </Text>
      <Keys
        items={[
          ['enter', 'open the page again'],
          ['esc', 'cancel'],
        ]}
      />
    </Box>
  );
}

export function Login() {
  const { signIn, back } = useApp();
  const abort = useRef<AbortController | null>(null);
  const [connect, setConnect] = useState({ code: '', url: '' });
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
          : 'No signed-in LeetCode session was found in Firefox. Use "Sign in with my browser" instead.',
      );
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setStep('menu');
  };

  const viaExtension = async () => {
    setError('');
    setConnect({ code: '', url: '' });
    setStep('connect');
    const controller = new AbortController();
    abort.current = controller;
    try {
      const started = await startConnect({ verify: verifySession, signal: controller.signal });
      setConnect({ code: started.code, url: started.url });
      openBrowser(started.url);
      const found = await started.done;
      return signIn(found.session, found.user);
    } catch (cause) {
      if (!(cause instanceof ConnectCancelled)) setError(errorMessage(cause));
    }
    setStep('menu');
  };

  const verify = async (session: Session) => {
    setError('');
    setStep('verifying');
    try {
      const user = await verifySession(session);
      if (user) return signIn(session, user);
      setError('LeetCode did not accept that. Copy it again from a tab where you are signed in.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setStep('menu');
  };

  const paste = () => {
    setError('');
    setStep('session');
  };
  const withExtension = {
    label: 'Sign in with my browser',
    hint: 'one click, with the LeetVibe Connect extension',
    run: () => void viaExtension(),
  };
  const findSession = {
    label: isMac ? 'Find my browser session' : 'Find my Firefox session',
    hint: isMac ? 'if macOS asks, click Allow, not Always Allow' : 'if you are signed in to LeetCode in Firefox',
    run: () => void detect(),
  };
  // macOS can read the session of the browser you already use, so that comes first there.
  const actions: Array<{ label: string; hint?: string; run: () => void }> = [
    ...(isMac ? [findSession, withExtension] : [withExtension, findSession]),
    { label: 'Paste from my browser', hint: 'no extension: copy one line from DevTools', run: paste },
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
      {step === 'connect' ? (
        <ConnectWait code={connect.code} url={connect.url} onCancel={() => abort.current?.abort()} />
      ) : null}
      {step === 'session' || step === 'csrf' ? (
        <Box flexDirection="column">
          {step === 'session' ? (
            <Box paddingX={1} flexDirection="column">
              <Text color={C.muted}>In a browser where you are signed in to leetcode.com:</Text>
              <Text>
                <Text color={C.accent} bold>1 </Text>Press F12, open the <Text bold>Network</Text> tab, then reload the page.
              </Text>
              <Text>
                <Text color={C.accent} bold>2 </Text>Click the first row in the list (leetcode.com).
              </Text>
              <Text>
                <Text color={C.accent} bold>3 </Text>Under Request Headers, right-click <Text bold>Cookie</Text> → Copy value. Paste it here.
              </Text>
              <Text color={C.muted}>Never share that text with anyone: it is your login.</Text>
            </Box>
          ) : (
            <Text color={C.muted}>
              {' '}One more: DevTools → Application → Cookies → leetcode.com → copy the value of csrftoken.
            </Text>
          )}
          <Text> </Text>
          {step === 'session' ? (
            <PasteField
              key="session"
              label="Paste"
              onCancel={() => setStep('menu')}
              onSubmit={(value) => {
                const found = parsePasted(value);
                if (found.session && found.csrf) return void verify({ session: found.session, csrf: found.csrf });
                if (!found.session) {
                  setError('That text has no LEETCODE_SESSION in it. Copy the whole Cookie value and paste again.');
                  return;
                }
                setError('');
                setPasted(found.session);
                setStep('csrf');
              }}
            />
          ) : (
            <PasteField
              key="csrf"
              label="csrftoken"
              onCancel={() => setStep('menu')}
              onSubmit={(value) => void verify({ session: pasted, csrf: parsePasted(value).csrf ?? value })}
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
