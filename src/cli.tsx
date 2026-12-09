#!/usr/bin/env node
import { render } from 'ink';
import { clearSession, deleteSecret, GITHUB_TOKEN } from './auth/store.js';
import { loadConfig } from './lib/config.js';
import { enterApp } from './lib/terminal.js';
import { startAutoUpdate } from './lib/update.js';
import { VERSION } from './lib/version.js';
import { App } from './ui/App.js';

const HELP = `LeetVibe ${VERSION} - LeetCode in your terminal

Usage
  leetvibe                 Open the app
  leetvibe <search words>  Open the app with a problem search
  leetvibe logout          Remove the saved LeetCode session and GitHub access
  leetvibe --version
  leetvibe --help

Inside the app, type / to see all commands.`;

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
} else if (args.includes('--version') || args.includes('-v')) {
  console.log(VERSION);
} else if (args[0] === 'logout') {
  clearSession();
  deleteSecret(GITHUB_TOKEN);
  console.log('Signed out. The saved LeetCode session and GitHub access were removed from this computer.');
} else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('LeetVibe needs an interactive terminal.');
  process.exitCode = 1;
} else {
  const config = loadConfig();
  enterApp(config.mouse !== false);
  void startAutoUpdate(config.autoUpdate !== false);
  render(<App initialSearch={args.join(' ') || undefined} />);
}
