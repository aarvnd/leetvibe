import { clean } from '../lib/text.js';
import type { RepoFile } from './layout.js';

export class GitHubError extends Error {
  constructor(
    text: string,
    public status: number,
  ) {
    super(text);
    this.name = 'GitHubError';
  }
}

function describe(status: number, text: string): string {
  if (status === 401) return 'GitHub rejected the token. Paste a new one.';
  if (status === 403) return 'The token is not allowed to write to this repo (it needs Contents: read and write).';
  if (status === 404) return 'Repo not found, or the token cannot see it.';
  return `GitHub returned an error (${status}): ${clean(text).slice(0, 120)}`;
}

/**
 * Token mode: writes through the GitHub REST API, one commit per solution.
 * Keep one instance per repo: it remembers the branch tip, so a push is three requests.
 */
export class ApiBackend {
  constructor(
    private token: string,
    private owner: string,
    private repo: string,
    private branch: string,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`https://api.github.com/repos/${this.owner}/${this.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'leetvibe',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) throw new GitHubError(describe(res.status, text), res.status);
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Checks the token and returns the repo's default branch. */
  async verify(): Promise<{ branch: string }> {
    const info = await this.request<{ default_branch: string; permissions?: { push?: boolean } }>('GET', '');
    if (info.permissions && info.permissions.push === false) {
      throw new GitHubError(describe(403, ''), 403);
    }
    return { branch: info.default_branch };
  }

  /** What the branch looks like, including commits made here that the branch does not point at yet. */
  private state: { head: string | null; tree: string | null; dirs: string[] } | null = null;
  /** Commits created on GitHub but not yet on the branch, kept so they can be redone on a newer tip. */
  private pending: Array<{ files: RepoFile[]; message: string; when?: Date }> = [];
  private who: Promise<{ name: string; email: string }> | null = null;

  /**
   * Name and email for a dated commit. GitHub fills these in by itself only when the commit has no
   * author block at all, and a date needs one. Asked once, and only when a date is wanted.
   */
  private identity(): Promise<{ name: string; email: string }> {
    this.who ??= (async () => {
      const res = await fetch('https://api.github.com/user', {
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'leetvibe',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      if (!res.ok) throw new GitHubError(describe(res.status, text), res.status);
      const user = JSON.parse(text) as { id?: number; login?: string; name?: string | null; email?: string | null };
      if (!user.login || !user.id) throw new GitHubError('GitHub did not say whose token this is', 500);
      // The noreply address is tied to the account, so the commit counts on the profile.
      return { name: user.name || user.login, email: user.email || `${user.id}+${user.login}@users.noreply.github.com` };
    })();
    this.who.catch(() => (this.who = null));
    return this.who;
  }

  /** The author and committer blocks for a commit dated `when`; nothing when it is dated now. */
  private async signature(when?: Date): Promise<{ author?: object; committer?: object }> {
    if (!when) return {};
    const by = { ...(await this.identity()), date: when.toISOString() };
    return { author: by, committer: by };
  }

  /** Commit sha at the tip of the branch, or null for an empty repo. */
  private async head(): Promise<string | null> {
    try {
      const ref = await this.request<{ object: { sha: string } }>('GET', `/git/ref/heads/${this.branch}`);
      return ref.object.sha;
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 404 || error.status === 409)) return null;
      throw error;
    }
  }

  /** Read the branch tip once; later calls work from memory. */
  private async load(): Promise<{ head: string | null; tree: string | null; dirs: string[] }> {
    if (this.state) return this.state;
    const head = await this.head();
    if (!head) return (this.state = { head: null, tree: null, dirs: [] });
    const tree = await this.request<{ sha: string; tree: Array<{ path: string; type: string }> }>(
      'GET',
      `/git/trees/${head}`,
    );
    const dirs = tree.tree.filter((entry) => entry.type === 'tree').map((entry) => entry.path);
    return (this.state = { head, tree: tree.sha, dirs });
  }

  async listDirs(): Promise<string[]> {
    return [...(await this.load()).dirs];
  }

  /**
   * Returns false when the files are already identical in the repo.
   * The commit exists on GitHub afterwards, but the branch only moves on flush().
   */
  async commit(files: RepoFile[], message: string, when?: Date): Promise<boolean> {
    const state = await this.load();
    const signature = await this.signature(when);
    if (!state.head) {
      // The Git Data API does not work on an empty repo: create the files one by one.
      for (const file of files) {
        await this.request('PUT', `/contents/${file.path}`, {
          message,
          branch: this.branch,
          content: Buffer.from(file.content).toString('base64'),
          ...signature,
        });
      }
      this.state = null;
      return true;
    }
    const tree = await this.request<{ sha: string }>('POST', '/git/trees', {
      base_tree: state.tree,
      tree: files.map((file) => ({ path: file.path, mode: '100644', type: 'blob', content: file.content })),
    });
    if (tree.sha === state.tree) return false;
    const commit = await this.request<{ sha: string }>('POST', '/git/commits', {
      message,
      tree: tree.sha,
      parents: [state.head],
      ...signature,
    });
    state.head = commit.sha;
    state.tree = tree.sha;
    for (const file of files) {
      const top = file.path.split('/')[0]!;
      if (file.path.includes('/') && !state.dirs.includes(top)) state.dirs.push(top);
    }
    this.pending.push({ files, message, when });
    return true;
  }

  private async moveBranch(): Promise<void> {
    await this.request('PATCH', `/git/refs/heads/${this.branch}`, { sha: this.state!.head });
    this.pending = [];
  }

  /** Point the branch at the commits made since the last flush. */
  async flush(): Promise<void> {
    if (this.pending.length === 0 || !this.state?.head) return;
    try {
      await this.moveBranch();
    } catch (error) {
      if (!(error instanceof GitHubError) || error.status !== 422) throw error;
      // Someone else pushed in the meantime: make the same commits again on top of the new tip.
      const redo = this.pending;
      this.pending = [];
      this.state = null;
      for (const entry of redo) await this.commit(entry.files, entry.message, entry.when);
      if (this.pending.length > 0) await this.moveBranch();
    }
  }
}
