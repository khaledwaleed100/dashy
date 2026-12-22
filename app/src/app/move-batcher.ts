/**
 * Turns a stream of small float finger deltas into integer mouse moves, at most one batch per ~16 ms.
 * Pure TypeScript: the scheduler is injectable so it can be tested without real timers.
 */
export interface Batcher {
  add(dx: number, dy: number, t?: number): void;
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

const ACCEL_FROM = 0.24; // px/ms below which there is no extra gain
const ACCEL_TO = 1.7; // px/ms at which the gain tops out
const ACCEL_MAX = 1; // extra gain at the top: x2 in total
const STROKE_GAP_MS = 100; // a pause this long starts a new stroke (no velocity known for its first event)
const EPS = 1e-9; // float noise guard so 100 x 0.4 sums to exactly 40

/** Acceleration rule: finger speed above 0.24 px/ms gains up to +100% (x2 at 1.7 px/ms), independent of the screen's event rate, so a fast flick travels farther than the same distance moved slowly. */
export function accel(pxPerMs: number): number {
  return 1 + ACCEL_MAX * Math.min(1, Math.max(0, (pxPerMs - ACCEL_FROM) / (ACCEL_TO - ACCEL_FROM)));
}

export function createBatcher(o: BatcherOptions): Batcher {
  const interval = o.intervalMs ?? 16;
  const schedule = o.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.cancel ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let ax = 0;
  let ay = 0;
  let handle: unknown = null;
  let has = false;
  let lastT: number | null = null;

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
    add(dx, dy, t = Date.now()) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(t)) return;
      let sp = o.speed();
      if (!Number.isFinite(sp) || sp <= 0) sp = 1; // a bad stored value must never poison the accumulator
      let gain = 1;
      if (lastT !== null && t - lastT <= STROKE_GAP_MS) gain = accel(Math.hypot(dx, dy) / Math.max(t - lastT, 1));
      lastT = t;
      ax += dx * sp * gain; // gain is applied before the remainder carry
      ay += dy * sp * gain;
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
      lastT = null;
    },
  };
}
