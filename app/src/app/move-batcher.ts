/**
 * Turns a stream of small float finger deltas into integer mouse moves, at most one batch per ~16 ms.
 * Pure TypeScript: the scheduler is injectable so it can be tested without real timers.
 */
export interface Batcher {
  add(dx: number, dy: number): void;
  flush(): void;
  stop(): void;
}

export interface BatcherOptions {
  send: (dx: number, dy: number) => void;
  speed: () => number;
  intervalMs?: number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (h: unknown) => void;
}

const ACCEL_FROM = 4; // px per input event below which there is no extra gain
const ACCEL_SPAN = 24; // the gain reaches its maximum this many px/event later
const ACCEL_MAX = 1; // extra gain at the top: x2 in total
const EPS = 1e-9; // float noise guard so 100 x 0.4 sums to exactly 40

/** Acceleration rule: an input event that moves more than 4 px gains up to +100% (x2 at 28 px per event), so a fast flick travels farther than the same distance moved slowly. */
export function accel(magnitude: number): number {
  return 1 + ACCEL_MAX * Math.min(1, Math.max(0, (magnitude - ACCEL_FROM) / ACCEL_SPAN));
}

export function createBatcher(o: BatcherOptions): Batcher {
  const interval = o.intervalMs ?? 16;
  const schedule = o.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.cancel ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let ax = 0;
  let ay = 0;
  let handle: unknown = null;
  let has = false;

  const clearTimer = () => {
    if (has) { cancel(handle); handle = null; has = false; }
  };
  const flush = () => {
    clearTimer();
    const ix = Math.trunc(ax + Math.sign(ax) * EPS);
    const iy = Math.trunc(ay + Math.sign(ay) * EPS);
    if (ix === 0 && iy === 0) return; // keep the remainder for the next batch
    ax -= ix;
    ay -= iy;
    o.send(ix, iy);
  };
  return {
    add(dx, dy) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      const g = o.speed() * accel(Math.hypot(dx, dy));
      ax += dx * g;
      ay += dy * g;
      if (!has) {
        has = true;
        handle = schedule(() => { has = false; handle = null; flush(); }, interval);
      }
    },
    flush,
    stop() {
      clearTimer();
      ax = 0;
      ay = 0;
    },
  };
}
