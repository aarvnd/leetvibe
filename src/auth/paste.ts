/**
 * Find the two LeetCode cookies in whatever the person pasted: the browser's "Cookie" request
 * header, a "Copy as cURL" command, or a bare LEETCODE_SESSION value.
 */
export interface Pasted {
  session?: string;
  csrf?: string;
}

export function parsePasted(text: string): Pasted {
  const clean = text.replace(/\s+/g, '');
  const session = clean.match(/LEETCODE_SESSION=([A-Za-z0-9._-]{20,})/)?.[1];
  const csrf = clean.match(/csrftoken=([A-Za-z0-9]{16,})/)?.[1];
  if (session || csrf) return { session, csrf };
  // Nothing named: a long token on its own is the session value copied by hand.
  return /^[A-Za-z0-9._-]{20,}$/.test(clean) ? { session: clean } : {};
}
