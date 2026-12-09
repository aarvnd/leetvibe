import type { AiConfig } from '../lib/config.js';
import { clean } from '../lib/text.js';

export interface AiServer {
  /** Ollama, LM Studio ... */
  name: string;
  baseUrl: string;
  model: string;
  models: string[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Local servers that speak the OpenAI chat API, on their default ports. */
const CANDIDATES = [
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { name: 'llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1' },
  { name: 'Jan', baseUrl: 'http://127.0.0.1:1337/v1' },
];

async function listModels(baseUrl: string): Promise<string[]> {
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    return (body.data ?? []).map((model) => clean(String(model.id ?? ''))).filter(Boolean);
  } catch {
    return [];
  }
}

/** Models made for code are a better default than whatever happens to be first. */
export function pickModel(models: string[], preferred?: string): string {
  if (preferred && models.includes(preferred)) return preferred;
  return models.find((model) => /cod(e|er)/i.test(model)) ?? models.find((model) => !/embed/i.test(model)) ?? models[0]!;
}

/** True when the URL points at this computer. */
export function isLoopback(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
  } catch {
    return false;
  }
}

/** Where a server runs, for display. */
export function serverPlace(baseUrl: string): string {
  if (isLoopback(baseUrl)) return 'runs on this machine';
  try {
    return `REMOTE server: ${new URL(baseUrl).host}`;
  } catch {
    return 'REMOTE server';
  }
}

/** Find a running local LLM server. Nothing is sent anywhere except this machine. */
export async function detectAi(config?: AiConfig): Promise<AiServer | null> {
  // A server on another machine would receive the problem and your code, so it needs allowRemote.
  const custom =
    config?.baseUrl && (isLoopback(config.baseUrl) || config.allowRemote === true)
      ? [{ name: 'Custom', baseUrl: config.baseUrl.replace(/\/$/, '') }]
      : [];
  const candidates = [...custom, ...CANDIDATES];
  const found = await Promise.all(
    candidates.map(async (candidate) => ({ ...candidate, models: await listModels(candidate.baseUrl) })),
  );
  const server = found.find((candidate) => candidate.models.length > 0);
  if (!server) return null;
  return { ...server, model: pickModel(server.models, config?.model) };
}

/** Hide the private reasoning some models print before their answer. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();
}

/** Stream a chat completion, yielding text as it arrives. */
export async function* streamChat(
  server: Pick<AiServer, 'baseUrl' | 'model'>,
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<string> {
  const res = await fetch(`${server.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: server.model, messages, stream: true, temperature: 0.3 }),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`The local model returned an error (${res.status}).`);
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const data = line.trim().replace(/^data:\s*/, '');
      if (!data || data === line.trim()) continue;
      if (data === '[DONE]') return;
      try {
        const delta = (JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]
          ?.delta?.content;
        if (typeof delta === 'string' && delta) yield clean(delta);
      } catch {
        // partial or keep-alive line
      }
    }
  }
}
