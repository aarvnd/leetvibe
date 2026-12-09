import { Box } from 'ink';
import { useEffect, useMemo, useState } from 'react';
import { Client } from '../api/client.js';
import { whoami, type User } from '../api/queries.js';
import { clearSession, loadSession, saveSession, type Session } from '../auth/store.js';
import { loadConfig, saveConfig, type Config } from '../lib/config.js';
import { AppContext, type AppState, type Screen } from './context.js';
import { GitHub } from './GitHub.js';
import { Help } from './Help.js';
import { Home } from './Home.js';
import { LangPicker } from './LangPicker.js';
import { Login } from './Login.js';
import { useMouseInput } from './mouse.js';
import { ProblemList } from './ProblemList.js';
import { ProblemView } from './ProblemView.js';
import { Sheets } from './Sheets.js';
import { Stats } from './Stats.js';
import { Spinner } from './util.js';

function render(screen: Screen) {
  switch (screen.name) {
    case 'home':
      return <Home />;
    case 'login':
      return <Login />;
    case 'list':
      return <ProblemList search={screen.search} />;
    case 'problem':
      return <ProblemView slug={screen.slug} />;
    case 'stats':
      return <Stats />;
    case 'sheets':
      return <Sheets id={screen.id} />;
    case 'lang':
      return <LangPicker />;
    case 'github':
      return <GitHub repo={screen.repo} />;
    case 'help':
      return <Help />;
  }
}

export function App({ initialSearch }: { initialSearch?: string }) {
  useMouseInput();
  const [booting, setBooting] = useState(true);
  const [client, setClient] = useState(() => new Client());
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfigState] = useState<Config>(loadConfig);
  const [stack, setStack] = useState<Screen[]>([{ name: 'home' }]);

  useEffect(() => {
    const start: Screen[] = [{ name: 'home' }];
    if (initialSearch) start.push({ name: 'list', search: initialSearch });

    const session = loadSession();
    if (!session) {
      setStack([...start, { name: 'login' }]);
      setBooting(false);
      return;
    }
    const candidate = new Client(session);
    whoami(candidate)
      .then((me) => {
        if (me.isSignedIn) {
          setClient(candidate);
          setUser(me);
          setStack(start);
        } else {
          // Saved session expired
          setStack([...start, { name: 'login' }]);
        }
      })
      .catch(() => setStack(start))
      .finally(() => setBooting(false));
  }, []);

  const state = useMemo<AppState>(
    () => ({
      client,
      user,
      config,
      setConfig: (next: Config) => {
        setConfigState(next);
        saveConfig(next);
      },
      go: (screen: Screen) => setStack((previous) => [...previous, screen]),
      back: () => setStack((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous)),
      signIn: (session: Session, me: User) => {
        saveSession(session);
        setClient(new Client(session));
        setUser(me);
        setStack((previous) => {
          const rest = previous.filter((screen) => screen.name !== 'login');
          return rest.length > 0 ? rest : [{ name: 'home' }];
        });
      },
      signOut: () => {
        clearSession();
        setClient(new Client());
        setUser(null);
      },
    }),
    [client, user, config],
  );

  if (booting) return <Spinner label="Starting LeetVibe…" />;

  const screen = stack[stack.length - 1]!;
  // The key makes every navigation mount a fresh screen, so no state leaks between problems.
  return (
    <AppContext.Provider value={state}>
      <Box key={`${stack.length}:${screen.name}`} flexDirection="column">
        {render(screen)}
      </Box>
    </AppContext.Provider>
  );
}
