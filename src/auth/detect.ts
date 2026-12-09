import { Client } from '../api/client.js';
import { whoami, type User } from '../api/queries.js';
import { CHROMIUM_BROWSERS, chromiumSessions, cookieFiles } from './chromium.js';
import { firefoxSessions } from './firefox.js';
import type { Session } from './store.js';

export interface Detected {
  session: Session;
  user: User;
  browser: string;
}

/** Check a session against LeetCode. Returns the user only when really signed in. */
export async function verifySession(session: Session): Promise<User | null> {
  const user = await whoami(new Client(session));
  return user.isSignedIn ? user : null;
}

/**
 * Look for a working LeetCode login in the installed browsers.
 * `onProgress` gets the browser name being checked.
 */
export async function detectSession(onProgress?: (browser: string) => void): Promise<Detected | null> {
  const sources: Array<{ browser: string; load: () => Promise<Session[]> }> = [];
  if (process.platform === 'darwin') {
    for (const browser of CHROMIUM_BROWSERS) {
      if (cookieFiles(browser).length > 0) {
        sources.push({ browser: browser.name, load: () => chromiumSessions(browser) });
      }
    }
  }
  sources.push({ browser: 'Firefox', load: firefoxSessions });

  for (const source of sources) {
    onProgress?.(source.browser);
    let sessions: Session[] = [];
    try {
      sessions = await source.load();
    } catch {
      continue;
    }
    for (const session of sessions) {
      try {
        const user = await verifySession(session);
        if (user) return { session, user, browser: source.browser };
      } catch {
        // network problem or bad cookie: try the next one
      }
    }
  }
  return null;
}
