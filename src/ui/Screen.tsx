import { Box } from 'ink';
import type { ReactNode } from 'react';
import { useTermSize } from './util.js';

/**
 * Full-window column. One row is left free at the bottom: when output is as tall
 * as the terminal, Ink repaints the whole screen on every update and it flickers.
 */
export function Screen({ children }: { children: ReactNode }) {
  const { cols, rows } = useTermSize();
  return (
    <Box flexDirection="column" width={cols} height={Math.max(5, rows - 1)}>
      {children}
    </Box>
  );
}

/** Centers its children in a column of at most `max` characters. */
export function Centered({ max, children }: { max: number; children: ReactNode }) {
  const { cols } = useTermSize();
  return (
    <Box justifyContent="center">
      <Box flexDirection="column" width={Math.min(cols - 2, max)}>
        {children}
      </Box>
    </Box>
  );
}
