import { createContext, useContext } from 'react';
import type { Client } from '../api/client.js';
import type { User } from '../api/queries.js';
import type { Session } from '../auth/store.js';
import type { Config } from '../lib/config.js';

export type Screen =
  | { name: 'home' }
  | { name: 'login' }
  | { name: 'list'; search?: string }
  | { name: 'problem'; slug: string }
  | { name: 'stats' }
  | { name: 'sheets'; id?: string }
  | { name: 'lang' }
  | { name: 'github'; repo?: string }
  | { name: 'help' };

export interface AppState {
  client: Client;
  /** null when browsing without an account */
  user: User | null;
  config: Config;
  setConfig: (config: Config) => void;
  go: (screen: Screen) => void;
  back: () => void;
  signIn: (session: Session, user: User) => void;
  signOut: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error('AppContext is missing');
  return state;
}
