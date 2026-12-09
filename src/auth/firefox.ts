import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withDbCopy } from './chromium.js';
import type { Session } from './store.js';

function profileDirs(): string[] {
  const home = os.homedir();
  const roots =
    process.platform === 'darwin'
      ? [path.join(home, 'Library', 'Application Support', 'Firefox', 'Profiles')]
      : process.platform === 'win32'
        ? [path.join(process.env['APPDATA'] ?? path.join(home, 'AppData', 'Roaming'), 'Mozilla', 'Firefox', 'Profiles')]
        : [path.join(home, '.mozilla', 'firefox'), path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox')];
  const dirs: string[] = [];
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root)) dirs.push(path.join(root, entry));
    } catch {
      // Firefox not installed
    }
  }
  return dirs;
}

/** Firefox keeps cookie values unencrypted in cookies.sqlite. */
export async function firefoxSessions(): Promise<Session[]> {
  const sessions: Session[] = [];
  for (const dir of profileDirs()) {
    const file = path.join(dir, 'cookies.sqlite');
    if (!fs.existsSync(file)) continue;
    try {
      const rows = await withDbCopy(
        file,
        (db) =>
          db
            .prepare(
              `SELECT name, value FROM moz_cookies
               WHERE (host = 'leetcode.com' OR host LIKE '%.leetcode.com')
                 AND name IN ('LEETCODE_SESSION', 'csrftoken')
               ORDER BY creationTime DESC`,
            )
            .all() as Array<Record<string, unknown>>,
      );
      const pick = (name: string) => rows.find((row) => row.name === name)?.value;
      const session = pick('LEETCODE_SESSION');
      const csrf = pick('csrftoken');
      if (typeof session === 'string' && typeof csrf === 'string') sessions.push({ session, csrf });
    } catch {
      // unreadable profile
    }
  }
  return sessions;
}
