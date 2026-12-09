import path from 'node:path';

/**
 * Removes control characters from text that came from outside (LeetCode, a model, GitHub).
 * Without this, an escape sequence in a problem statement could write to the clipboard,
 * change the window title or draw fake links. Tab and newline stay.
 */
export function clean(text: string): string {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

/** clean() for every string inside a parsed JSON value. */
export function cleanDeep<T>(value: T): T {
  if (typeof value === 'string') return clean(value) as T;
  if (Array.isArray(value)) return value.map(cleanDeep) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cleanDeep(entry)])) as T;
  }
  return value;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ID = /^\d+$/;

export function isProblemRef(id: string, slug: string): boolean {
  return ID.test(id) && SLUG.test(slug) && slug.length <= 200;
}

/** Problem ids and slugs become folder and file names, so anything unusual is refused. */
export function assertProblemRef(id: string, slug: string): void {
  if (!isProblemRef(id, slug)) throw new Error('LeetCode sent a problem id or name that cannot be used as a folder name.');
}

/** Resolves `relative` inside `root` and refuses anything that would land outside it. */
export function insideRoot(root: string, relative: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Refusing to write outside ${base}.`);
  }
  return target;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
