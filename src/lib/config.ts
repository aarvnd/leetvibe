import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface GitHubConfig {
  /** owner/name */
  repo: string;
  branch: string;
  /** git = the machine's own git and credentials, token = GitHub API with a saved token */
  mode: 'git' | 'token';
  /** Push automatically when a submission is accepted */
  auto: boolean;
  /** Remote URL that worked (git mode) */
  remote?: string;
}

export interface AiConfig {
  /** Base URL of a local OpenAI-compatible server, e.g. http://localhost:11434/v1 */
  baseUrl: string;
  model: string;
  /** Must be true before a baseUrl on another machine is used: your code would leave this computer */
  allowRemote?: boolean;
}

export interface Config {
  /** LeetCode language slug, e.g. python3, cpp, java */
  lang: string;
  /** Editor command, e.g. "code -w" or "vim". Empty = auto-detect. */
  editor: string;
  /** Folder where solution files are kept */
  workspace: string;
  /** Mouse clicks and wheel. Off = the terminal's own text selection works without a modifier key. */
  mouse?: boolean;
  /** false = never install new versions automatically (a notice is still shown) */
  autoUpdate?: boolean;
  github?: GitHubConfig;
  ai?: AiConfig;
}

export const configDir = path.join(
  process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'),
  'leetvibe',
);
const configFile = path.join(configDir, 'config.json');

const defaults: Config = {
  lang: 'python3',
  editor: '',
  workspace: path.join(os.homedir(), 'leetvibe'),
};

export function loadConfig(): Config {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Partial<Config>;
    return { ...defaults, ...raw };
  } catch {
    return { ...defaults };
  }
}

/** The config folder holds secrets (off macOS) and private repo clones: only the owner may enter. */
export function ensureConfigDir(): void {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(configDir, 0o700);
}

export function saveConfig(config: Config): void {
  ensureConfigDir();
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
}
