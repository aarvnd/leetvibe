import { BASE, type Client } from './client.js';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';
/** null = not started, "ac" = solved, "notac" = attempted */
export type SolveStatus = 'ac' | 'notac' | null;

export interface User {
  isSignedIn: boolean;
  username: string;
  isPremium: boolean;
}

export interface ProblemSummary {
  id: string;
  title: string;
  slug: string;
  difficulty: Difficulty;
  acRate: number;
  paidOnly: boolean;
  status: SolveStatus;
}

export interface CodeSnippet {
  lang: string;
  langSlug: string;
  code: string;
}

export interface Problem extends Omit<ProblemSummary, 'acRate'> {
  /** Internal id that the judge endpoints need (differs from the visible number) */
  questionId: string;
  /** HTML. null for premium problems the account cannot open. */
  content: string | null;
  exampleTestcases: string[];
  tags: string[];
  snippets: CodeSnippet[];
}

export interface Daily {
  date: string;
  done: boolean;
  problem: Pick<ProblemSummary, 'id' | 'title' | 'slug' | 'difficulty'>;
}

export interface ListFilters {
  search?: string;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  status?: 'NOT_STARTED' | 'AC' | 'TRIED';
}

export interface Stats {
  /** Unix day timestamp (seconds, UTC midnight) -> submissions that day */
  calendar: Record<string, number>;
  totalActiveDays: number;
  /** Longest streak inside the calendar window, as LeetCode reports it */
  maxStreak: number;
  solved: Record<'All' | Difficulty, number>;
  total: Record<'All' | Difficulty, number>;
}

/**
 * The only reliable login check. Other queries answer anonymous sessions with
 * data that looks signed in (e.g. the daily's userStatus is "NotStart").
 */
export async function whoami(client: Client): Promise<User> {
  const data = await client.gql<{
    userStatus: { isSignedIn: boolean; username: string; isPremium: boolean | null } | null;
  }>('query globalData { userStatus { isSignedIn username isPremium } }');
  return {
    isSignedIn: Boolean(data.userStatus?.isSignedIn),
    username: data.userStatus?.username ?? '',
    isPremium: Boolean(data.userStatus?.isPremium),
  };
}

export async function getDaily(client: Client): Promise<Daily> {
  const data = await client.gql<{
    activeDailyCodingChallengeQuestion: {
      date: string;
      userStatus: string;
      question: { questionFrontendId: string; title: string; titleSlug: string; difficulty: Difficulty };
    };
  }>(
    `query questionOfToday {
      activeDailyCodingChallengeQuestion {
        date userStatus
        question { questionFrontendId title titleSlug difficulty }
      }
    }`,
  );
  const daily = data.activeDailyCodingChallengeQuestion;
  return {
    date: daily.date,
    done: daily.userStatus === 'Finish',
    problem: {
      id: daily.question.questionFrontendId,
      title: daily.question.title,
      slug: daily.question.titleSlug,
      difficulty: daily.question.difficulty,
    },
  };
}

export async function listProblems(
  client: Client,
  options: { skip: number; limit: number; filters: ListFilters },
): Promise<{ total: number; problems: ProblemSummary[] }> {
  const filters: Record<string, unknown> = {};
  if (options.filters.search) filters.searchKeywords = options.filters.search;
  if (options.filters.difficulty) filters.difficulty = options.filters.difficulty;
  if (options.filters.status) filters.status = options.filters.status;

  const data = await client.gql<{
    questionList: {
      totalNum: number;
      data: Array<{
        acRate: number;
        difficulty: Difficulty;
        questionFrontendId: string;
        isPaidOnly: boolean;
        status: SolveStatus;
        title: string;
        titleSlug: string;
      }>;
    } | null;
  }>(
    `query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
      questionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
        totalNum
        data { acRate difficulty questionFrontendId isPaidOnly status title titleSlug }
      }
    }`,
    { categorySlug: '', skip: options.skip, limit: options.limit, filters },
  );
  return {
    total: data.questionList?.totalNum ?? 0,
    problems: (data.questionList?.data ?? []).map((q) => ({
      id: q.questionFrontendId,
      title: q.title,
      slug: q.titleSlug,
      difficulty: q.difficulty,
      acRate: q.acRate,
      paidOnly: q.isPaidOnly,
      status: q.status,
    })),
  };
}

export async function getProblem(client: Client, slug: string): Promise<Problem | null> {
  const data = await client.gql<{
    question: {
      questionId: string;
      questionFrontendId: string;
      title: string;
      titleSlug: string;
      difficulty: Difficulty;
      isPaidOnly: boolean;
      status: SolveStatus;
      content: string | null;
      exampleTestcaseList: string[] | null;
      topicTags: Array<{ name: string }> | null;
      codeSnippets: CodeSnippet[] | null;
    } | null;
  }>(
    `query questionData($titleSlug: String!) {
      question(titleSlug: $titleSlug) {
        questionId questionFrontendId title titleSlug difficulty isPaidOnly status content
        exampleTestcaseList
        topicTags { name }
        codeSnippets { lang langSlug code }
      }
    }`,
    { titleSlug: slug },
    `${BASE}/problems/${slug}/`,
  );
  const q = data.question;
  if (!q) return null;
  return {
    id: q.questionFrontendId,
    questionId: q.questionId,
    title: q.title,
    slug: q.titleSlug,
    difficulty: q.difficulty,
    paidOnly: q.isPaidOnly,
    status: q.status,
    content: q.content,
    exampleTestcases: q.exampleTestcaseList ?? [],
    tags: (q.topicTags ?? []).map((tag) => tag.name),
    snippets: q.codeSnippets ?? [],
  };
}

type Counts = Array<{ difficulty: 'All' | Difficulty; count: number }>;

function toRecord(counts: Counts | undefined | null): Record<'All' | Difficulty, number> {
  const record = { All: 0, Easy: 0, Medium: 0, Hard: 0 };
  for (const entry of counts ?? []) record[entry.difficulty] = entry.count;
  return record;
}

export async function getStats(client: Client, username: string): Promise<Stats> {
  const data = await client.gql<{
    matchedUser: {
      userCalendar: { streak: number; totalActiveDays: number; submissionCalendar: string } | null;
      submitStatsGlobal: { acSubmissionNum: Counts } | null;
    } | null;
    allQuestionsCount: Counts;
  }>(
    `query userStats($username: String!) {
      matchedUser(username: $username) {
        userCalendar { streak totalActiveDays submissionCalendar }
        submitStatsGlobal { acSubmissionNum { difficulty count } }
      }
      allQuestionsCount { difficulty count }
    }`,
    { username },
    `${BASE}/u/${username}/`,
  );
  let calendar: Record<string, number> = {};
  try {
    calendar = JSON.parse(data.matchedUser?.userCalendar?.submissionCalendar ?? '{}');
  } catch {
    // keep empty
  }
  return {
    calendar,
    totalActiveDays: data.matchedUser?.userCalendar?.totalActiveDays ?? 0,
    maxStreak: data.matchedUser?.userCalendar?.streak ?? 0,
    solved: toRecord(data.matchedUser?.submitStatsGlobal?.acSubmissionNum),
    total: toRecord(data.allQuestionsCount),
  };
}

export interface AcceptedSubmission {
  id: string;
  /** Language slug, e.g. java, python3 */
  lang: string;
  code: string;
  runtime: string;
  memory: string;
  runtimePercentile: number | null;
  memoryPercentile: number | null;
  /** When it was submitted, in Unix seconds; null when LeetCode did not say */
  timestamp: number | null;
}

export interface SubmissionSummary {
  id: string;
  /** e.g. Accepted, Wrong Answer, Time Limit Exceeded */
  status: string;
  /** Language slug, e.g. java, python3 */
  lang: string;
  runtime: string;
  memory: string;
  /** Unix seconds; null when LeetCode did not say */
  timestamp: number | null;
}

function unixSeconds(value: unknown): number | null {
  return /^\d{9,11}$/.test(String(value ?? '')) ? Number(value) : null;
}

/** The signed-in user's latest submissions for a problem, newest first (at most 20). */
export async function submissionList(client: Client, slug: string): Promise<SubmissionSummary[]> {
  const list = await client.gql<{
    questionSubmissionList: {
      submissions: Array<{
        id?: string | number | null;
        statusDisplay?: string | null;
        lang?: string | null;
        runtime?: string | null;
        memory?: string | null;
        timestamp?: string | number | null;
      }> | null;
    } | null;
  }>(
    `query submissionList($offset: Int!, $limit: Int!, $questionSlug: String!) {
      questionSubmissionList(offset: $offset, limit: $limit, questionSlug: $questionSlug) {
        submissions { id statusDisplay lang runtime memory timestamp }
      }
    }`,
    { offset: 0, limit: 20, questionSlug: slug },
    `${BASE}/problems/${slug}/submissions/`,
  );
  return (list.questionSubmissionList?.submissions ?? [])
    .filter((item) => /^\d+$/.test(String(item.id ?? '')))
    .map((item) => ({
      id: String(item.id),
      status: item.statusDisplay ?? '',
      lang: item.lang ?? '',
      runtime: item.runtime && item.runtime !== 'N/A' ? item.runtime : '',
      memory: item.memory && item.memory !== 'N/A' ? item.memory : '',
      timestamp: unixSeconds(item.timestamp),
    }));
}

export interface SubmissionCode {
  code: string;
  runtime: string;
  memory: string;
  runtimePercentile: number | null;
  memoryPercentile: number | null;
}

/** The code and numbers of one of the signed-in user's submissions. */
export async function submissionCode(client: Client, id: string, slug: string): Promise<SubmissionCode | null> {
  const details = await client.gql<{
    submissionDetails: {
      code: string;
      runtimeDisplay: string | null;
      runtimePercentile: number | null;
      memoryDisplay: string | null;
      memoryPercentile: number | null;
    } | null;
  }>(
    `query submissionDetails($submissionId: Int!) {
      submissionDetails(submissionId: $submissionId) {
        code runtimeDisplay runtimePercentile memoryDisplay memoryPercentile
      }
    }`,
    { submissionId: Number(id) },
    `${BASE}/problems/${slug}/submissions/${id}/`,
  );
  const detail = details.submissionDetails;
  if (!detail) return null;
  return {
    code: detail.code,
    runtime: detail.runtimeDisplay ?? '',
    memory: detail.memoryDisplay ?? '',
    runtimePercentile: detail.runtimePercentile,
    memoryPercentile: detail.memoryPercentile,
  };
}

/**
 * The most recent accepted submission of the signed-in user for a problem, with its code.
 * With `lang`, the most recent accepted one in that language.
 */
export async function latestAccepted(client: Client, slug: string, lang?: string): Promise<AcceptedSubmission | null> {
  const accepted = (await submissionList(client, slug)).find(
    (item) => item.status === 'Accepted' && (!lang || item.lang === lang),
  );
  if (!accepted) return null;
  const detail = await submissionCode(client, accepted.id, slug);
  if (!detail) return null;
  return { id: accepted.id, lang: accepted.lang, ...detail, timestamp: accepted.timestamp };
}
