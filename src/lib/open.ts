import { spawn } from 'node:child_process';

/** Only pages LeetVibe itself needs: GitHub's device page and its own local connect page. */
export function canOpen(url: string): boolean {
  return url.startsWith('https://github.com/') || /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(url);
}

/** Opens a page in the default browser; returns false when that is not possible. */
export function openBrowser(url: string): boolean {
  if (!canOpen(url)) return false;
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    spawn(command as string, args as string[], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
    return true;
  } catch {
    return false;
  }
}
