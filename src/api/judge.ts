import { BASE, LeetCodeError, type Client } from './client.js';

/** The judge has not produced a verdict yet. This does NOT mean the code was rejected. */
export class JudgeTimeout extends LeetCodeError {
  constructor(public checkId: string) {
    super('LeetCode has not returned a verdict yet.');
    this.name = 'JudgeTimeout';
  }
}

export interface VerdictCase {
  ok: boolean;
  input: string;
  output: string;
  expected: string;
  stdout: string;
}

export interface Verdict {
  kind: 'run' | 'submit';
  ok: boolean;
  /** Accepted, Wrong Answer, Compile Error, Time Limit Exceeded ... */
  title: string;
  runtime: string;
  memory: string;
  runtimePercentile: number | null;
  memoryPercentile: number | null;
  passed: number | null;
  total: number | null;
  cases: VerdictCase[];
  /** Compile or runtime error text */
  error: string;
}

type Raw = Record<string, unknown>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => String(item ?? '')) : [];

const referer = (slug: string) => `${BASE}/problems/${slug}/`;

/** Run code against the given testcases (one argument per line). Returns the id to poll. */
export async function startRun(
  client: Client,
  input: { slug: string; questionId: string; lang: string; code: string; dataInput: string },
): Promise<string> {
  const res = await client.request<{ interpret_id?: string }>(
    'POST',
    `/problems/${input.slug}/interpret_solution/`,
    {
      lang: input.lang,
      question_id: input.questionId,
      typed_code: input.code,
      data_input: input.dataInput,
    },
    referer(input.slug),
  );
  if (!res.interpret_id) throw new LeetCodeError('LeetCode did not start the run.');
  return res.interpret_id;
}

/** Submit code for a real verdict. Returns the submission id to poll. */
export async function startSubmit(
  client: Client,
  input: { slug: string; questionId: string; lang: string; code: string },
): Promise<string> {
  const res = await client.request<{ submission_id?: number }>(
    'POST',
    `/problems/${input.slug}/submit/`,
    { lang: input.lang, question_id: input.questionId, typed_code: input.code },
    referer(input.slug),
  );
  if (res.submission_id == null) throw new LeetCodeError('LeetCode did not accept the submission.');
  return String(res.submission_id);
}

/**
 * Wait until judging finishes. "SUCCESS" only means the judge is done, not that the answer is right.
 * On timeout it throws JudgeTimeout: poll the same id again, never resubmit.
 */
export async function poll(
  client: Client,
  slug: string,
  checkId: string,
  timeoutMs = 180_000,
): Promise<Raw> {
  const deadline = Date.now() + timeoutMs;
  let delay = 800;
  while (Date.now() < deadline) {
    await sleep(delay);
    const res = await client.request<Raw>(
      'GET',
      `/submissions/detail/${checkId}/check/`,
      undefined,
      referer(slug),
    );
    if (res.state === 'SUCCESS') return res;
    delay = Math.min(delay + 300, 2500);
  }
  throw new JudgeTimeout(checkId);
}

export function normalizeRun(raw: Raw, dataInput: string): Verdict {
  const error = str(raw.full_compile_error) || str(raw.full_runtime_error);
  const answers = list(raw.code_answer);
  const expected = list(raw.expected_code_answer);
  const stdout = list(raw.std_output_list);
  const compare = str(raw.compare_result);
  const total = num(raw.total_testcases) ?? Math.max(answers.length, expected.length);

  const lines = dataInput.split('\n');
  const perCase = total > 0 ? Math.max(1, Math.floor(lines.length / total)) : lines.length;
  const cases: VerdictCase[] = [];
  if (!error) {
    for (let i = 0; i < total; i++) {
      cases.push({
        ok: compare ? compare[i] === '1' : answers[i] === expected[i],
        input: lines.slice(i * perCase, (i + 1) * perCase).join('\n'),
        output: answers[i] ?? '',
        expected: expected[i] ?? '',
        stdout: stdout[i] ?? '',
      });
    }
  }

  const ran = raw.run_success === true;
  const ok = ran && (raw.correct_answer === true || (cases.length > 0 && cases.every((c) => c.ok)));
  const status = str(raw.status_msg) || 'Unknown';
  return {
    kind: 'run',
    ok,
    title: !ran ? status : ok ? 'Accepted' : 'Wrong Answer',
    runtime: str(raw.status_runtime),
    memory: str(raw.status_memory),
    runtimePercentile: null,
    memoryPercentile: null,
    passed: ran ? cases.filter((c) => c.ok).length : null,
    total: ran ? total : null,
    cases,
    error,
  };
}

export function normalizeSubmit(raw: Raw): Verdict {
  const title = str(raw.status_msg) || 'Unknown';
  const ok = title === 'Accepted';
  const error = str(raw.full_compile_error) || str(raw.full_runtime_error);
  const cases: VerdictCase[] = [];
  const input = str(raw.input_formatted) || str(raw.last_testcase);
  if (!ok && !str(raw.full_compile_error) && input) {
    cases.push({
      ok: false,
      input,
      output: str(raw.code_output),
      expected: str(raw.expected_output),
      stdout: str(raw.std_output),
    });
  }
  return {
    kind: 'submit',
    ok,
    title,
    runtime: str(raw.status_runtime),
    memory: str(raw.status_memory),
    runtimePercentile: num(raw.runtime_percentile),
    memoryPercentile: num(raw.memory_percentile),
    passed: num(raw.total_correct),
    total: num(raw.total_testcases),
    cases,
    error,
  };
}
