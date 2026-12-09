import { useStdin } from 'ink';
import { useEffect, useRef } from 'react';

export interface MouseEvent {
  /** 1-based column and row */
  x: number;
  y: number;
  kind: 'down' | 'up' | 'drag' | 'move' | 'wheelUp' | 'wheelDown';
}

interface Region {
  y: number;
  x1: number;
  x2: number;
  onPress: () => void;
  /** Called with true when the pointer arrives, false when it leaves */
  onHover?: (over: boolean) => void;
}

const PATTERN = /\x1b?\[<(\d+);(\d+);(\d+)([Mm])/g;
/** What a mouse report looks like once Ink has turned it into "typed" input. */
export const MOUSE_INPUT = /^\x1b?\[<\d+;\d+;\d+[Mm]$/;

const regions = new Map<string, Region[]>();
let screenHandler: ((event: MouseEvent) => void) | null = null;

export function parseMouse(raw: string): MouseEvent[] {
  const events: MouseEvent[] = [];
  for (const match of raw.matchAll(PATTERN)) {
    const code = Number(match[1]);
    const base = { x: Number(match[2]), y: Number(match[3]) };
    if (code & 64) events.push({ ...base, kind: code & 1 ? 'wheelDown' : 'wheelUp' });
    else if ((code & 35) === 35) events.push({ ...base, kind: 'move' });
    else if ((code & 3) !== 0) continue; // only the left button
    else if (code & 32) events.push({ ...base, kind: 'drag' });
    else events.push({ ...base, kind: match[4] === 'M' ? 'down' : 'up' });
  }
  return events;
}

function regionAt(event: MouseEvent): { key: string; region: Region } | null {
  for (const [id, list] of regions) {
    const index = list.findIndex(
      (region) => region.y === event.y && event.x >= region.x1 && event.x <= region.x2,
    );
    if (index >= 0) return { key: `${id}:${index}`, region: list[index]! };
  }
  return null;
}

let hovered: { key: string; region: Region } | null = null;

function dispatch(event: MouseEvent): void {
  const hit = regionAt(event);
  if (hit?.key !== hovered?.key) {
    hovered?.region.onHover?.(false);
    hit?.region.onHover?.(true);
    hovered = hit;
  }
  if (event.kind === 'down' && hit) return hit.region.onPress();
  if (event.kind === 'move') return;
  screenHandler?.(event);
}

/** Mount once at the top of the app: turns terminal mouse reports into events. */
export function useMouseInput(): void {
  const { internal_eventEmitter: emitter } = useStdin() as ReturnType<typeof useStdin> & {
    internal_eventEmitter?: NodeJS.EventEmitter;
  };
  useEffect(() => {
    if (!emitter) return;
    const onInput = (raw: unknown) => {
      if (typeof raw === 'string') for (const event of parseMouse(raw)) dispatch(event);
    };
    emitter.on('input', onInput);
    return () => {
      emitter.removeListener('input', onInput);
    };
  }, [emitter]);
}

/** Clickable areas of a component; null removes them. */
export function setRegions(id: string, list: Region[] | null): void {
  if (list) regions.set(id, list);
  else regions.delete(id);
}

/** Wheel, drag and clicks that hit no button go to the current screen. */
export function useScreenMouse(handler: (event: MouseEvent) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const own = (event: MouseEvent) => latest.current(event);
    screenHandler = own;
    return () => {
      if (screenHandler === own) screenHandler = null;
    };
  }, []);
}
