// Builds the small Swift helper that lets LeetVibe use the model built into macOS.
// It only builds on an Apple silicon Mac with the Swift compiler; elsewhere it does nothing.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const strict = process.argv.includes('--require');
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  if (strict) throw new Error('The Apple Intelligence helper can only be built on an Apple silicon Mac.');
  console.log('Skipping the Apple Intelligence helper: not an Apple silicon Mac.');
  process.exit(0);
}
mkdirSync('vendor', { recursive: true });
try {
  execFileSync(
    'swiftc',
    ['-O', '-target', 'arm64-apple-macos26.0', 'native/apple-ai.swift', '-o', 'vendor/leetvibe-apple-ai'],
    { stdio: 'inherit' },
  );
  console.log('Built vendor/leetvibe-apple-ai');
} catch (error) {
  if (strict) throw error;
  console.log('Skipping the Apple Intelligence helper: the Swift compiler is not available.');
}
