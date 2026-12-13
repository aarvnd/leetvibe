import { describe, expect, it } from 'vitest';
import type { Client } from '../src/api/client.js';
import { latestAccepted, submissionList } from '../src/api/queries.js';
import { historyTop } from '../src/ui/HistoryPane.js';
import { answerCode } from '../src/ai/prompts.js';

/** A client that answers GraphQL by query name, and records what it was asked. */
function fakeClient(answers: Record<string, unknown>) {
  const asked: Array<{ name: string; variables: Record<string, unknown> }> = [];
  const client = {
    gql: async (query: string, variables: Record<string, unknown> = {}) => {
      const name = query.match(/query (\w+)/)![1]!;
      asked.push({ name, variables });
      return answers[name];
    },
  } as unknown as Client;
  return { client, asked };
}

const list = {
  questionSubmissionList: {
    submissions: [
      { id: '30', statusDisplay: 'Wrong Answer', lang: 'cpp', runtime: 'N/A', memory: 'N/A', timestamp: '1733800000' },
      { id: '20', statusDisplay: 'Accepted', lang: 'python3', runtime: '52 ms', memory: '17.1 MB', timestamp: '1700000000' },
      { id: 'bad', statusDisplay: 'Accepted', lang: 'java' },
      { id: 10, statusDisplay: 'Accepted', lang: 'java', timestamp: 'soon' },
    ],
  },
};

describe('submission history', () => {
  it('reads the list and drops what it cannot use', async () => {
    const { client } = fakeClient({ submissionList: list });
    expect(await submissionList(client, 'two-sum')).toEqual([
      { id: '30', status: 'Wrong Answer', lang: 'cpp', runtime: '', memory: '', timestamp: 1733800000 },
      { id: '20', status: 'Accepted', lang: 'python3', runtime: '52 ms', memory: '17.1 MB', timestamp: 1700000000 },
      { id: '10', status: 'Accepted', lang: 'java', runtime: '', memory: '', timestamp: null },
    ]);
  });

  it('is empty when LeetCode sends nothing', async () => {
    const { client } = fakeClient({ submissionList: { questionSubmissionList: null } });
    expect(await submissionList(client, 'two-sum')).toEqual([]);
  });

  it('takes the newest accepted one for the last accepted code', async () => {
    const { client, asked } = fakeClient({
      submissionList: list,
      submissionDetails: {
        submissionDetails: {
          code: 'class Solution: pass',
          runtimeDisplay: '52 ms',
          runtimePercentile: 80,
          memoryDisplay: '17.1 MB',
          memoryPercentile: 40,
        },
      },
    });
    expect(await latestAccepted(client, 'two-sum')).toEqual({
      id: '20',
      lang: 'python3',
      code: 'class Solution: pass',
      runtime: '52 ms',
      memory: '17.1 MB',
      runtimePercentile: 80,
      memoryPercentile: 40,
      timestamp: 1700000000,
    });
    expect(asked.at(-1)).toEqual({ name: 'submissionDetails', variables: { submissionId: 20 } });
  });

  it('keeps the chosen row in view', () => {
    expect(historyTop(0, 5, 10)).toBe(0);
    expect(historyTop(15, 20, 10)).toBe(10);
    expect(historyTop(8, 20, 10)).toBe(3);
  });

  it('takes the code out of an AI answer', () => {
    expect(answerCode('Use a map.\n```java\nclass Solution {}\n```\nO(n).')).toBe('class Solution {}');
    expect(answerCode('```\na\n```\nand\n```py\nb\n```')).toBe('a\n\nb');
    expect(answerCode('```java\nclass Solution {')).toBe('class Solution {');
    expect(answerCode('Just a hint.')).toBeNull();
  });
});

describe('last accepted code in a language', () => {
  const details = { submissionDetails: { code: 'class Solution {}', runtimeDisplay: '1 ms', runtimePercentile: 90, memoryDisplay: '40 MB', memoryPercentile: 50 } };

  it('skips a newer accepted submission in another language', async () => {
    const { client, asked } = fakeClient({ submissionList: list, submissionDetails: details });
    expect((await latestAccepted(client, 'two-sum', 'java'))?.id).toBe('10');
    expect(asked.at(-1)!.variables).toEqual({ submissionId: 10 });
    expect((await latestAccepted(client, 'two-sum'))?.id).toBe('20');
    expect(await latestAccepted(client, 'two-sum', 'rust')).toBeNull();
  });
});
