import type { Difficulty } from '../api/queries.js';
import { assertProblemRef, escapeHtml } from '../lib/text.js';
import { LANGUAGES } from '../lib/workspace.js';

/** One accepted solution, ready to be written to the repo. */
export interface SyncItem {
  id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
  /** Problem statement HTML; null for premium problems the account cannot read */
  content: string | null;
  lang: string;
  code: string;
  runtime: string;
  memory: string;
  runtimePercentile: number | null;
  memoryPercentile: number | null;
  /** When the solution was accepted on LeetCode, in Unix seconds. The commit carries this date. */
  solvedAt?: number | null;
}

const EARLIEST = Date.UTC(2015, 0, 1) / 1000; // LeetCode opened in 2015

/**
 * The date a solution's commit should carry: the day it was accepted, so a backfill does not put a
 * year of work on one day. undefined (commit dated now) when the time is missing or impossible.
 */
export function commitDate(item: Pick<SyncItem, 'solvedAt'>, now = Date.now()): Date | undefined {
  const at = item.solvedAt;
  if (typeof at !== 'number' || !Number.isInteger(at)) return undefined;
  if (at < EARLIEST || at * 1000 > now + 60_000) return undefined;
  return new Date(at * 1000);
}

export interface RepoFile {
  path: string;
  content: string;
}

/** Accepts owner/name, an https URL or an SSH URL. */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const match = input
    .trim()
    .replace(/\.git$/, '')
    .match(/^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@[^/]+\/)?([\w.-]+)\/([\w.-]+)\/?$/);
  return match ? { owner: match[1]!, repo: match[2]! } : null;
}

export function extensionFor(lang: string): string {
  if (lang === 'python') return 'py';
  return LANGUAGES.find((entry) => entry.slug === lang)?.ext ?? 'txt';
}

/**
 * Folder of a problem. An existing "<anything>-<slug>" folder is reused, because older
 * tools numbered folders differently and a second folder for the same problem is worse.
 */
export function folderFor(item: Pick<SyncItem, 'id' | 'slug'>, existing: string[]): string {
  assertProblemRef(item.id, item.slug);
  const pattern = new RegExp(`^\\d+-${item.slug}$`);
  return existing.find((name) => pattern.test(name)) ?? `${item.id}-${item.slug}`;
}

const BADGE = { Easy: 'brightgreen', Medium: 'orange', Hard: 'red' } as const;

export function readme(item: SyncItem): string {
  const header =
    `<h2><a href="https://leetcode.com/problems/${item.slug}">${escapeHtml(item.title)}</a></h2> ` +
    `<img src='https://img.shields.io/badge/Difficulty-${item.difficulty}-${BADGE[item.difficulty]}' ` +
    `alt='Difficulty: ${item.difficulty}' /><hr>`;
  return header + (item.content ?? '') + '\n';
}

function measure(value: string, percentile: number | null): string {
  if (!value) return 'n/a';
  return percentile == null ? value : `${value} (${percentile.toFixed(2)}%)`;
}

export function commitMessage(item: SyncItem): string {
  return `Time: ${measure(item.runtime, item.runtimePercentile)} | Memory: ${measure(item.memory, item.memoryPercentile)} - LeetVibe`;
}

export function filesFor(item: SyncItem, existing: string[]): RepoFile[] {
  const folder = folderFor(item, existing);
  const code = item.code.endsWith('\n') ? item.code : item.code + '\n';
  return [
    { path: `${folder}/${item.slug}.${extensionFor(item.lang)}`, content: code },
    { path: `${folder}/README.md`, content: readme(item) },
  ];
}
