import type { Session } from '../auth/store.js';
import { cleanDeep } from '../lib/text.js';

export const BASE = 'https://leetcode.com';
const USER_AGENT = 'Mozilla/5.0 (compatible; leetvibe/0.1)';

export class LeetCodeError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'LeetCodeError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function describe(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return `LeetCode refused the request (${status}). Your session may have expired: run /login.`;
    case 429:
      return 'LeetCode is rate limiting you. Wait a minute and try again.';
    default:
      return `LeetCode returned an error (${status}).`;
  }
}

export class Client {
  constructor(public session: Session | null = null) {}

  private headers(referer: string, hasBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept: 'application/json',
      origin: BASE,
      referer,
    };
    if (hasBody) headers['content-type'] = 'application/json';
    if (this.session) {
      headers.cookie = `LEETCODE_SESSION=${this.session.session}; csrftoken=${this.session.csrf}`;
      headers['x-csrftoken'] = this.session.csrf;
    }
    return headers;
  }

  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    referer = `${BASE}/problemset/`,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(BASE + path, {
          method,
          headers: this.headers(referer, body !== undefined),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
          // LeetCode's API does not redirect; following one could carry the CSRF token elsewhere.
          redirect: 'error',
        });
      } catch (error) {
        throw new LeetCodeError(
          `Could not reach LeetCode: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (res.status === 429 && attempt < 3) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new LeetCodeError(describe(res.status), res.status);
      try {
        return cleanDeep(JSON.parse(text)) as T;
      } catch {
        throw new LeetCodeError('LeetCode sent a response that is not JSON.', res.status);
      }
    }
  }

  /** GraphQL call. Partial data is returned as-is; it only throws when there is no data at all. */
  async gql<T>(query: string, variables: Record<string, unknown> = {}, referer?: string): Promise<T> {
    const result = await this.request<{ data?: T | null; errors?: Array<{ message: string }> }>(
      'POST',
      '/graphql',
      { query, variables },
      referer,
    );
    if (result.data == null) {
      throw new LeetCodeError(result.errors?.[0]?.message ?? 'LeetCode returned no data.');
    }
    return result.data;
  }
}
