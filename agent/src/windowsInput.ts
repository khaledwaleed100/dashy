import type { InputSink } from './input.ts';
import type { Worker } from './worker.ts';

type Timers = { setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void };
const COALESCE_MS = 16;

// The Windows input sink: one lazily started, input-only helper (its own process, never the shared one).
// - move/scroll are summed and written at most once per ~16 ms (nothing lost; a sum of 0 writes nothing);
//   any button, key or text call first writes whatever is pending, so order against clicks is kept.
// - The helper is closed after idleMs without input and started again on the next call.
// - If the helper died, the new one gets a release as its very first line; typed text and key presses from before
//   the death are never replayed.
// - Every promise returned settles: the worker's own 5 s limit rejects a helper that never answers. Typing is never
//   retried after a failure (it could be typed twice). Known limit: an abandoned operation may still be performed
//   late by a slow helper.
export function windowsInputSink(o: { spawn: () => Worker; idleMs?: number } & Timers): InputSink & { close(): void } {
  const { spawn, idleMs = 120_000, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h as ReturnType<typeof setTimeout>) } = o;
  let w: Worker | null = null, started = false, gate: Promise<void> | null = null;
  let flushT: unknown = null, idleT: unknown = null;
  let mx = 0, my = 0, sx = 0, sy = 0;
  const held = { left: false, right: false }; // mouse buttons believed down; only these can stay down when the helper goes away
  const anyHeld = () => held.left || held.right;

  const idle = () => {
    idleT = null;
    if (flushT !== null || anyHeld()) { idleT = setTimer(idle, idleMs); return; } // busy or something held: keep the helper
    const c = w; w = null; started = false; c?.close();
  };
  // The helper to use now, started if needed. Counts as activity.
  const touch = (): Worker => {
    if (idleT !== null) clearTimer(idleT);
    idleT = setTimer(idle, idleMs);
    if (!w) { w = spawn(); started = false; }
    else if (started && !w.alive()) { // it died: let go of anything it left held before anything else is written
      const c = w;
      const g: Promise<void> = c.call('release').then(() => {}, () => {}).then(() => { if (gate === g) gate = null; });
      gate = g; held.left = held.right = false;
    }
    started = true;
    return w;
  };
  const write = (op: string, extra: Record<string, unknown>) => {
    const c = touch();
    if (gate) gate.then(() => c.fire(op, extra)); else c.fire(op, extra);
  };
  const flush = () => {
    if (flushT !== null) { clearTimer(flushT); flushT = null; }
    const [dx, dy, ex, ey] = [mx, my, sx, sy];
    mx = my = sx = sy = 0;
    if (dx !== 0 || dy !== 0) write('move', { dx, dy });
    if (ex !== 0 || ey !== 0) write('scroll', { dx: ex, dy: ey });
  };
  const arm = () => { if (flushT === null) flushT = setTimer(flush, COALESCE_MS); };
  const call = async (op: string, extra: Record<string, unknown>): Promise<void> => {
    flush();
    const c = touch();
    if (gate) await gate;
    await c.call(op, undefined, extra);
  };

  return {
    move(dx, dy) { mx += dx; my += dy; arm(); },
    scroll(dx, dy) { sx += dx; sy += dy; arm(); },
    button(b, down) {
      flush();
      held[b] = down;
      write('btn', { b, down });
    },
    // Stops the helper and every timer (agent shutdown, tests). Pending movement is dropped.
    close() {
      for (const h of [flushT, idleT]) if (h !== null) clearTimer(h);
      flushT = idleT = null; mx = my = sx = sy = 0;
      const c = w; w = null; started = false; c?.close();
    },
    key: (key, mods) => call('key', { key, mods }),
    text: (text) => call('text', { text }),
    async releaseAll() {
      if (flushT !== null) { clearTimer(flushT); flushT = null; }
      mx = my = sx = sy = 0; // movement that was never written is dropped
      if (!w && !anyHeld()) return; // no helper, nothing held
      held.left = held.right = false;
      const c = touch();
      if (gate) await gate;
      await c.call('release');
    },
  };
}
