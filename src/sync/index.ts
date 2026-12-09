import type { Client } from '../api/client.js';
import { getProblem, latestAccepted, type Problem } from '../api/queries.js';
import { deleteSecret, getSecret, GITHUB_TOKEN, setSecret } from '../auth/store.js';
import type { GitHubConfig } from '../lib/config.js';
import { ApiBackend } from './api.js';
import fs from 'node:fs';
import { assertBranch, candidateRemotes, connectGit, GitBackend, repoDir } from './git.js';
import { commitDate, commitMessage, filesFor, parseRepo, type RepoFile, type SyncItem } from './layout.js';

export interface Backend {
  listDirs(): Promise<string[]>;
  /** `when` dates the commit (author and committer); left out, the commit is dated now. */
  commit(files: RepoFile[], message: string, when?: Date): Promise<boolean>;
  flush(): Promise<void>;
}

function split(repo: string): { owner: string; repo: string } {
  const parsed = parseRepo(repo);
  if (!parsed) throw new Error(`"${repo}" is not a GitHub repo. Use owner/name.`);
  return parsed;
}

export function openBackend(config: GitHubConfig): Backend {
  const { owner, repo } = split(config.repo);
  if (config.mode === 'git') return new GitBackend(repoDir(owner, repo), config.branch);
  const token = getSecret(GITHUB_TOKEN);
  if (!token) throw new Error('The GitHub token is missing. Open /github and paste it again.');
  return new ApiBackend(token, owner, repo, config.branch);
}

/** Try the machine's git first. null means: no write access that way, ask for a token. */
export async function connectWithGit(input: string): Promise<GitHubConfig | null> {
  const { owner, repo } = split(input);
  const result = await connectGit(repoDir(owner, repo), candidateRemotes(owner, repo));
  if (!result) return null;
  return { repo: `${owner}/${repo}`, branch: result.branch, mode: 'git', auto: true, remote: result.remote };
}

export async function connectWithToken(input: string, token: string): Promise<GitHubConfig> {
  const { owner, repo } = split(input);
  const { branch } = await new ApiBackend(token, owner, repo, 'main').verify();
  assertBranch(branch);
  setSecret(GITHUB_TOKEN, token);
  return { repo: `${owner}/${repo}`, branch, mode: 'token', auto: true };
}

/** Forget the token and delete the local clone. The grant on GitHub itself stays until the user revokes it there. */
export function disconnect(config?: GitHubConfig): void {
  deleteSecret(GITHUB_TOKEN);
  const parsed = config ? parseRepo(config.repo) : null;
  if (parsed) fs.rmSync(repoDir(parsed.owner, parsed.repo), { recursive: true, force: true });
}

/** Write one solution. `push: false` leaves pushing to a later flush() (used by backfill). */
export async function syncItem(
  backend: Backend,
  item: SyncItem,
  options: { push?: boolean } = {},
): Promise<'pushed' | 'unchanged'> {
  const existing = await backend.listDirs();
  const changed = await backend.commit(filesFor(item, existing), commitMessage(item), commitDate(item));
  if (changed && options.push !== false) await backend.flush();
  return changed ? 'pushed' : 'unchanged';
}

export function toItem(
  problem: Pick<Problem, 'id' | 'slug' | 'title' | 'difficulty' | 'content'> & { paidOnly?: boolean },
  solution: Pick<SyncItem, 'lang' | 'code' | 'runtime' | 'memory' | 'runtimePercentile' | 'memoryPercentile'> & {
    timestamp?: number | null;
  },
): SyncItem {
  return {
    id: problem.id,
    slug: problem.slug,
    title: problem.title,
    difficulty: problem.difficulty,
    // Premium statements are LeetCode's paid content: the README gets the title and link only.
    content: problem.paidOnly ? null : problem.content,
    // Field by field: a submission from LeetCode has its own `id`, which must not replace the problem's.
    lang: solution.lang,
    code: solution.code,
    runtime: solution.runtime,
    memory: solution.memory,
    runtimePercentile: solution.runtimePercentile,
    memoryPercentile: solution.memoryPercentile,
    solvedAt: solution.timestamp ?? null,
  };
}

/** Fetch the user's latest accepted submission of a problem from LeetCode. null = never accepted. */
export async function fetchItem(client: Client, slug: string, known?: Problem): Promise<SyncItem | null> {
  const [accepted, problem] = await Promise.all([latestAccepted(client, slug), known ?? getProblem(client, slug)]);
  if (!accepted || !problem) return null;
  return toItem(problem, accepted);
}
