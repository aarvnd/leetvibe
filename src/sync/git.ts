import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { configDir, ensureConfigDir } from '../lib/config.js';
import { insideRoot } from '../lib/text.js';
import type { RepoFile } from './layout.js';

const execFileAsync = promisify(execFile);

async function git(
  args: string[],
  cwd?: string,
  timeout = 120_000,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      // Never stop to ask for a password: fail so the app can fall back to a token.
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=10',
      ...extraEnv,
    },
  });
  return stdout.trim();
}

function message(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr;
  const text = (stderr || (error instanceof Error ? error.message : String(error))).trim();
  return text.split('\n').slice(-3).join(' ');
}

/** Branch names come from the remote; one that starts with "-" would be read by git as an option. */
export function assertBranch(branch: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(branch) || branch.includes('..') || branch.endsWith('/')) {
    throw new Error('The repo has a branch name LeetVibe will not use.');
  }
}

/**
 * Path for writing a repo file. Refuses anything outside the clone, and refuses to go through a
 * symlink: a link committed to the repo could otherwise make a push overwrite a file elsewhere.
 */
export function safeTarget(dir: string, relative: string): string {
  const target = insideRoot(dir, relative);
  let current = path.resolve(dir);
  for (const part of path.relative(current, target).split(path.sep)) {
    current = path.join(current, part);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch {
      break; // does not exist yet, so nothing below it does either
    }
    if (stat.isSymbolicLink()) throw new Error(`Refusing to write through a link in the repo: ${relative}`);
  }
  return target;
}

export function repoDir(owner: string, repo: string): string {
  return path.join(configDir, 'repos', `${owner}__${repo}`);
}

export function candidateRemotes(owner: string, repo: string): string[] {
  return [
    `git@github.com:${owner}/${repo}.git`,
    // GitHub also serves SSH on port 443, for networks that block port 22
    `ssh://git@ssh.github.com:443/${owner}/${repo}.git`,
    `https://github.com/${owner}/${repo}.git`,
  ];
}

/**
 * Clone the repo with the first remote that allows pushing.
 * Returns null when git is missing or no remote gives write access.
 */
export async function connectGit(
  dir: string,
  remotes: string[],
): Promise<{ remote: string; branch: string } | null> {
  try {
    await git(['--version']);
  } catch {
    return null;
  }
  for (const remote of remotes) {
    fs.rmSync(dir, { recursive: true, force: true });
    try {
      ensureConfigDir();
      // core.symlinks=false: links in the repo are checked out as small text files, never as links.
      await git(['clone', '--quiet', '-c', 'core.symlinks=false', '--end-of-options', remote, dir], undefined, 180_000);
      const branch = await git(['symbolic-ref', '--short', 'HEAD'], dir);
      assertBranch(branch);
      const empty = await git(['rev-parse', '--verify', 'HEAD'], dir).then(
        () => false,
        () => true,
      );
      // A dry-run push authenticates for writing without changing anything.
      if (!empty) {
        await git(['push', '--dry-run', '--quiet', '--end-of-options', 'origin', `HEAD:refs/heads/${branch}`], dir, 30_000);
      }
      return { remote, branch };
    } catch {
      // try the next remote
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return null;
}

/** Keep one instance per repo: it pulls once, then only pushes. */
/** Emails copied from examples, which GitHub cannot tie to the user's account. */
export function isPlaceholderEmail(email: string): boolean {
  const value = email.trim().toLowerCase();
  const domain = value.split('@')[1] ?? '';
  return (
    !value.includes('@') ||
    /(^|\.)(example\.(com|org|net)|localhost|local|invalid|test)$/.test(domain) ||
    /^(you|your[-_.]?email|email|user|name)@/.test(value)
  );
}

export class GitBackend {
  private pulled = false;
  private identified = false;

  constructor(
    private dir: string,
    private branch: string,
  ) {
    assertBranch(branch);
  }

  private async hasCommits(): Promise<boolean> {
    return git(['rev-parse', '--verify', 'HEAD'], this.dir).then(
      () => true,
      () => false,
    );
  }

  private async prepare(): Promise<void> {
    if (this.pulled) return;
    if (!fs.existsSync(path.join(this.dir, '.git'))) {
      throw new Error('The local copy of the repo is missing. Connect the repo again.');
    }
    if (await this.hasCommits()) {
      try {
        await git(['pull', '--rebase', '--quiet', '--end-of-options', 'origin', `refs/heads/${this.branch}`], this.dir);
      } catch (error) {
        throw new Error(`git pull failed: ${message(error)}`);
      }
    }
    this.pulled = true;
  }

  async listDirs(): Promise<string[]> {
    await this.prepare();
    return fs
      .readdirSync(this.dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== '.git')
      .map((entry) => entry.name);
  }

  /** Returns false when the files are already identical in the repo. */
  async commit(files: RepoFile[], commitMessage: string, when?: Date): Promise<boolean> {
    await this.prepare();
    if (!this.identified) {
      const name = await git(['config', 'user.name'], this.dir).catch(() => '');
      const email = await git(['config', 'user.email'], this.dir).catch(() => '');
      if (!name || !email) {
        throw new Error(
          'git does not know who you are. Run: git config --global user.name "Your Name" and git config --global user.email <the email of your GitHub account>',
        );
      }
      if (isPlaceholderEmail(email)) {
        throw new Error(
          `git's email is "${email}", a placeholder, so GitHub would not count these commits as yours (or would credit someone else). ` +
            'Run: git config --global user.email <the email of your GitHub account> (see github.com/settings/emails), then try again.',
        );
      }
      this.identified = true;
    }
    for (const file of files) {
      const target = safeTarget(this.dir, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
    await git(['add', '--', ...files.map((file) => file.path)], this.dir);
    const changed = await git(['diff', '--cached', '--quiet'], this.dir).then(
      () => false,
      () => true,
    );
    if (!changed) return false;
    const stamp = when?.toISOString();
    await git(
      ['commit', '--quiet', '-m', commitMessage],
      this.dir,
      undefined,
      stamp ? { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp } : {},
    );
    return true;
  }

  async flush(): Promise<void> {
    if (!(await this.hasCommits())) return;
    const push = () =>
      git(['push', '--quiet', '--end-of-options', 'origin', `HEAD:refs/heads/${this.branch}`], this.dir);
    try {
      await push();
    } catch {
      // Most likely the remote moved on (the repo is only pulled once per session): rebase and try once more.
      try {
        await git(['pull', '--rebase', '--quiet', '--end-of-options', 'origin', `refs/heads/${this.branch}`], this.dir);
        await push();
      } catch (error) {
        throw new Error(`git push failed: ${message(error)}`);
      }
    }
  }
}
