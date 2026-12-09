import { Text, useInput, useStdout } from 'ink';
import { useEffect, useState } from 'react';
import { clean } from '../lib/text.js';
import { C } from './kit.js';
import { MOUSE_INPUT } from './mouse.js';

/** Keyboard input. Same as Ink's useInput, but mouse reports never arrive as typed text. */
export const useKeys: typeof useInput = (handler, options) =>
  useInput((input, key) => {
    if (!MOUSE_INPUT.test(input)) handler(input, key);
  }, options);

export function errorMessage(error: unknown): string {
  return clean(error instanceof Error ? error.message : String(error));
}

export { difficultyColor } from './kit.js';

export function useTermSize(): { cols: number; rows: number } {
  const { stdout } = useStdout();
  const read = () => ({ cols: stdout.columns ?? 80, rows: stdout.rows ?? 24 });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    stdout.on('resize', onResize);
    return () => {
      stdout.off('resize', onResize);
    };
  }, [stdout]);
  return size;
}

interface EditKey {
  backspace: boolean;
  delete: boolean;
  ctrl: boolean;
  meta: boolean;
  return: boolean;
  tab: boolean;
  escape: boolean;
  upArrow: boolean;
  downArrow: boolean;
  leftArrow: boolean;
  rightArrow: boolean;
  pageUp: boolean;
  pageDown: boolean;
}

/** New value of a one-line text input after a key press. */
export function applyKey(value: string, input: string, key: EditKey): string {
  if (key.backspace || key.delete) return value.slice(0, -1);
  if (key.ctrl && input === 'u') return '';
  if (
    key.ctrl ||
    key.meta ||
    key.return ||
    key.tab ||
    key.escape ||
    key.upArrow ||
    key.downArrow ||
    key.leftArrow ||
    key.rightArrow ||
    key.pageUp ||
    key.pageDown
  ) {
    return value;
  }
  return value + input.replace(/[\r\n]/g, '');
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function Spinner({ label }: { label: string }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((value) => (value + 1) % FRAMES.length), 80);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text>
      <Text color={C.accent}>{FRAMES[frame]}</Text> <Text color={C.muted}>{label}</Text>
    </Text>
  );
}

/** The blinking-block style cursor used by the text inputs. */
export function Cursor() {
  return <Text inverse> </Text>;
}
