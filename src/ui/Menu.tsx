import { Box, Text, type DOMElement } from 'ink';
import { useEffect, useId, useRef, useState } from 'react';
import { C, screenPosition } from './kit.js';
import { setRegions } from './mouse.js';
import { useKeys } from './util.js';

export interface MenuItem {
  label: string;
  hint?: string;
}

/** Arrow-key list. Enter picks, Esc cancels. */
export function Menu({
  items,
  onSelect,
  onCancel,
  initial = 0,
}: {
  items: MenuItem[];
  onSelect: (index: number) => void;
  onCancel?: () => void;
  initial?: number;
}) {
  const [cursor, setCursor] = useState(Math.max(0, initial));
  useKeys((input, key) => {
    if (key.upArrow || input === 'k') setCursor((value) => (value - 1 + items.length) % items.length);
    else if (key.downArrow || input === 'j') setCursor((value) => (value + 1) % items.length);
    else if (key.return) onSelect(cursor);
    else if (key.escape) onCancel?.();
  });
  const labelWidth = Math.max(...items.map((item) => item.label.length)) + 2;
  // Rows can be clicked; the highlight follows the pointer.
  const id = useId();
  const ref = useRef<DOMElement>(null);
  useEffect(() => {
    const at = screenPosition(ref.current);
    if (!at) return;
    setRegions(
      id,
      items.map((item, index) => ({
        y: at.y + index,
        x1: at.x,
        x2: at.x + 3 + labelWidth + (item.hint ? item.hint.length + 1 : 0) - 1,
        onPress: () => onSelect(index),
        onHover: (over: boolean) => {
          if (over) setCursor(index);
        },
      })),
    );
  });
  useEffect(() => () => setRegions(id, null), [id]);
  return (
    <Box ref={ref} flexDirection="column">
      {items.map((item, index) => {
        const active = index === cursor;
        return (
          <Text key={item.label} backgroundColor={active ? C.select : undefined}>
            <Text color={C.accent}>{active ? ' ❯ ' : '   '}</Text>
            <Text color={active ? C.accent : undefined} bold={active}>
              {item.label.padEnd(labelWidth)}
            </Text>
            {item.hint ? <Text color={C.muted}>{item.hint} </Text> : null}
          </Text>
        );
      })}
    </Box>
  );
}
