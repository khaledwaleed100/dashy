import type { InputSink } from './input.ts';
import type { Worker } from './worker.ts';

type Timers = { setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void; now?: () => number };
type Motion = { kind: 'm' | 's'; c: Worker; dx: number; dy: number };
const QUIET_MS = 8;

// The Windows input sink: one lazily started, input-only helper (its own process, never the shared one).
// - move/scroll go out at once when nothing was written for 8 ms; otherwise they are summed and written when those 8 ms are over
//   (nothing lost; a sum of 0 writes nothing). They are plain lines, "m <dx> <dy>" and "s <dx> <dy>"; everything else is JSON.
//   Any button, key or text call first writes whatever is pending, so order against clicks is kept.
// - The helper is closed after idleMs without input and started again on the next call.
// - If the helper died, the new one gets a release as its very first line; typed text and key presses from before
//   the death are never replayed.
// - Every promise returned settles: the worker's own 5 s limit rejects a helper that never answers. Typing is never
//   retried after a failure (it could be typed twice). Known limit: an abandoned operation may still be performed
//   late by a slow helper.
export function windowsInputSink(o: { spawn: () => Worker; idleMs?: number; owesRelease?: boolean; firstCallMs?: number } & Timers): InputSink & { close(): void } {
  const { spawn, idleMs = 120_000, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now = () => performance.now() } = o;
  let w: Worker | null = null, started = false, gate: Promise<void> | null = null;
  // A helper that has answered nothing yet may still be starting (PowerShell compiling its C# can take well over the worker's 5 s):
  // its first call gets a longer limit so a slow start is waited for instead of killed and restarted from zero.
  let answered = false;
  const firstCallMs = o.firstCallMs ?? 20_000;
  const limitFor = (): number | undefined => (answered ? undefined : firstCallMs);
  const callOn = (c: Worker, op: string, extra?: Record<string, unknown>): Promise<void> => c.call(op, undefined, extra, limitFor()).then(() => { if (w === c) answered = true; });
  // Waits until no release is running; a release that starts meanwhile is waited for too (overlapping releases).
  // No await between the loop's last check and what the caller does next, so a release started by someone else a moment later cannot slip in between.
  const settled = async (): Promise<void> => { while (gate) await gate; };
  // owesRelease: a helper that was started died, so something it pressed may still be down. Cleared ONLY when a release succeeds;
  // until then nothing is written to a helper that has not first been released.
  // `o.owesRelease`: the agent itself may be a restart, and a killed predecessor's helper can have left a button or modifier down; the
  // first helper is released first (a release only lets go of what Windows reports as down, so a spurious one is harmless).
  let owesRelease = o.owesRelease === true;
  let flushT: unknown = null, idleT: unknown = null;
  let mx = 0, my = 0, sx = 0, sy = 0;
  let last = -Infinity; // when input was last written, or queued behind the gate
  // Writes and calls still waiting for a release. The gate is cleared a few microtasks before they go on; a write or call made in
  // between waits too, so after a release that succeeded it goes behind them. After a FAILED release it starts the next release and
  // may then go ahead of older ones, which start waiting for that release a moment later.
  let waiting = 0;
  // The movement that is the newest thing waiting, if it is: more of the same kind is added to it, so a slow release does not end in
  // a burst of thousands of lines. Anything else that starts waiting ends it, so nothing changes places.
  let tail: Motion | null = null;
  const held = { left: false, right: false }; // mouse buttons believed down; the helper is not closed while one is
  const anyHeld = () => held.left || held.right;
  const RESTARTING = 'The laptop input is restarting — try again.';

  const noteDeath = () => { if (w && started && !w.alive()) { owesRelease = true; held.left = held.right = false; } };
  const idle = () => {
    idleT = null;
    noteDeath(); // a helper that died while idle still owes its release
    if (flushT !== null || anyHeld()) { idleT = setTimer(idle, idleMs); return; }
    const c = w; w = null; started = false; c?.close();
  };
  // Owed from the moment it starts and cleared only on success. A helper that is still alive but did not answer (timed out) is
  // killed: the next call starts a fresh one, which is released first.
  const doRelease = (c: Worker): Promise<void> => {
    owesRelease = true;
    return callOn(c, 'release').then(() => { owesRelease = false; }, (e) => {
      if (c.alive()) { if (w === c) { w = null; started = false; } c.close(); }
      throw e;
    });
  };
  // A release that later writes wait for (the gate); `done` is the caller's view of the same release.
  const release = (c: Worker): Promise<void> => {
    const done = doRelease(c);
    const g: Promise<void> = done.then(() => {}, () => {}).then(() => { if (gate === g) gate = null; });
    gate = g; started = true; // the release call starts the helper
    return done;
  };
  // The helper to use now, started if needed. Counts as activity. If a release is owed it is the first line written to that helper.
  const touch = (): Worker => {
    if (idleT !== null) clearTimer(idleT);
    idleT = setTimer(idle, idleMs);
    noteDeath();
    if (!w) { w = spawn(); started = false; answered = false; }
    if (owesRelease && !gate) release(w).catch(() => {});
    return w;
  };
  // Usable only if still the current helper, alive, and nothing is owed.
  const usable = (c: Worker): boolean => { if (w !== c) return false; noteDeath(); return !owesRelease && (!started || c.alive()); }; // before its first write a helper is not running yet
  const write = (put: (c: Worker) => void, e: Motion | null = null) => {
    const c = touch();
    last = now();
    const send = () => { put(c); started = true; last = now(); };
    if (!gate && waiting === 0) { send(); return; }
    tail = e; waiting++;
    void (async () => {
      do await gate; while (gate);
      waiting--;
      if (e && tail === e) tail = null; // written or dropped now: nothing may be added to it any more
      if ((!e || e.dx !== 0 || e.dy !== 0) && usable(c)) send();
    })();
  };
  const motion = (kind: Motion['kind'], dx: number, dy: number) => {
    if (dx === 0 && dy === 0) return;
    const c = touch();
    if (tail && tail.kind === kind && tail.c === c) { tail.dx += dx; tail.dy += dy; last = now(); return; }
    const e: Motion = { kind, c, dx, dy };
    write((to) => to.line(`${kind} ${e.dx} ${e.dy}`), e);
  };
  const flush = () => {
    if (flushT !== null) { clearTimer(flushT); flushT = null; }
    const [dx, dy, ex, ey] = [mx, my, sx, sy];
    mx = my = sx = sy = 0;
    motion('m', dx, dy); motion('s', ex, ey);
  };
  // Compares the time itself as well: Windows timers can be several ms late, and an overdue movement goes out with the next move.
  const moved = () => {
    const left = last + QUIET_MS - now();
    if (left <= 0) flush(); else if (flushT === null) flushT = setTimer(flush, left);
  };
  const call = async (op: string, extra: Record<string, unknown>): Promise<void> => {
    flush();
    const c = touch();
    if (gate || waiting > 0) { tail = null; waiting++; do await gate; while (gate); waiting--; }
    if (!usable(c)) throw new Error(RESTARTING); // never typed into a helper that has not been released, never retried
    started = true; last = now();
    await callOn(c, op, extra);
  };

  return {
    move(dx, dy) { mx += dx; my += dy; moved(); },
    scroll(dx, dy) { sx += dx; sy += dy; moved(); },
    button(b, down) {
      flush();
      write((c) => c.fire('btn', { b, down }));
      held[b] = down; // after write(): touch() may have found a dead helper and reset what was held
    },
    // Stops the helper and every timer (agent shutdown, tests). Pending movement is dropped.
    close() {
      for (const h of [flushT, idleT]) if (h !== null) clearTimer(h);
      flushT = idleT = null; mx = my = sx = sy = 0; gate = null; tail = null;
      const c = w; w = null; started = false; c?.close();
    },
    key: (key, mods) => call('key', { key, mods }),
    text: (text) => call('text', { text }),
    async releaseAll() {
      if (flushT !== null) { clearTimer(flushT); flushT = null; }
      mx = my = sx = sy = 0; tail = null; // movement that was never written is dropped; later movement is not added to a line that was waiting before this release
      noteDeath();
      if (!w && !anyHeld() && !owesRelease) return; // no helper, nothing held, nothing owed
      const had = gate !== null;
      const c = touch();
      const mine = !had && gate !== null; // this call's own touch() started the release: one is enough
      held.left = held.right = false; // before waiting: a button pressed while the gate is open is held again and must stay noted
      await settled();
      if (w !== c || (mine && !owesRelease)) return; // closed or replaced while waiting, or the release it started has already succeeded
      await release(c);
    },
  };
}
