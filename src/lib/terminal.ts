/** Terminal modes the app switches on while it runs. */
const ALT_ON = '\x1b[?1049h\x1b[H';
const ALT_OFF = '\x1b[?1049l';
// 1000 = clicks, 1002 = drag, 1003 = pointer movement (for hover), 1006 = coordinates as plain numbers (works past column 223)
// 1007 off: otherwise some terminals (Apple Terminal) also turn each wheel step into arrow keys,
// and one wheel movement scrolls two things at once.
const MOUSE_ON = '\x1b[?1007l\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?1007h';

let mouse = false;

export function setMouse(on: boolean): void {
  mouse = on;
  process.stdout.write(on ? MOUSE_ON : MOUSE_OFF);
}

/** Take over the window like vim or htop do; the shell comes back untouched on exit. */
export function enterApp(withMouse: boolean): void {
  process.stdout.write(ALT_ON);
  if (withMouse) setMouse(true);
  process.on('exit', () => process.stdout.write(MOUSE_OFF + ALT_OFF));
  // 'exit' handlers do not run when a signal ends the process (closing the window, kill),
  // so turn signals into a normal exit: the terminal is restored and temporary files are removed.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
    process.on(signal, () => process.exit(code));
  }
}

/** Hand the terminal to another program (an editor), then take it back. */
export function suspendMouse<T>(run: () => T): T {
  const was = mouse;
  if (was) process.stdout.write(MOUSE_OFF);
  try {
    return run();
  } finally {
    if (was) process.stdout.write(MOUSE_ON);
  }
}
