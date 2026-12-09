import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { configDir } from '../lib/config.js';
import type { RepoFile } from './layout.js';

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd?: string, timeout = 120_000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      // Never stop to ask for a password: fail so the app can fall back to a token.
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=10',
    },
  });
  return stdout.trim();
}

function message(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr;
  const text = (stderr || (error instanceof Error ? error.message : String(error))).trim();
  return text.split('\n').slice(-3).join(' ');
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
      await git(['clone', '--quiet', remote, dir], undefined, 180_000);
      const branch = await git(['symbolic-ref', '--short', 'HEAD'], dir);
      const empty = await git(['rev-parse', '--verify', 'HEAD'], dir).then(
        () => false,
        () => true,
      );
      // A dry-run push authenticates for writing without changing anything.
      if (!empty) await git(['push', '--dry-run', '--quiet', 'origin', `HEAD:${branch}`], dir, 30_000);
      return { remote, branch };
    } catch {
      // try the next remote
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return null;
}

/** Keep one instance per repo: it pulls once, then only pushes. */
export class GitBackend {
  private pulled = false;
  private identified = false;

  constructor(
    private dir: string,
    private branch: string,
  ) {}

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
        await git(['pull', '--rebase', '--quiet', 'origin', this.branch], this.dir);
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
  async commit(files: RepoFile[], commitMessage: string): Promise<boolean> {
    await this.prepare();
    if (!this.identified) {
      const name = await git(['config', 'user.name'], this.dir).catch(() => '');
      const email = await git(['config', 'user.email'], this.dir).catch(() => '');
      if (!name || !email) {
        throw new Error(
          'git does not know who you are. Run: git config --global user.name "Your Name" and git config --global user.email you@example.com',
        );
      }
      this.identified = true;
    }
    for (const file of files) {
      const target = path.join(this.dir, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
    await git(['add', '--', ...files.map((file) => file.path)], this.dir);
    const changed = await git(['diff', '--cached', '--quiet'], this.dir).then(
      () => false,
      () => true,
    );
    if (!changed) return false;
    await git(['commit', '--quiet', '-m', commitMessage], this.dir);
    return true;
  }

  async flush(): Promise<void> {
    if (!(await this.hasCommits())) return;
    const push = () => git(['push', '--quiet', 'origin', `HEAD:${this.branch}`], this.dir);
    try {
      await push();
    } catch {
      // Most likely the remote moved on (the repo is only pulled once per session): rebase and try once more.
      try {
        await git(['pull', '--rebase', '--quiet', 'origin', this.branch], this.dir);
        await push();
      } catch (error) {
        throw new Error(`git push failed: ${message(error)}`);
      }
    }
  }
}
