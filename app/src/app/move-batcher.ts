/**
 * Turns a stream of small float finger deltas into integer mouse moves: the first movement is sent at once,
 * then at most one batch per animation frame.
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
  schedule?: (fn: () => void) => unknown;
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
  const schedule = o.schedule ?? ((fn: () => void) => requestAnimationFrame(fn));
  const cancel = o.cancel ?? ((h: unknown) => cancelAnimationFrame(h as number));
  let ax = 0;
  let ay = 0;
  let handle: unknown = null;
  let has = false;
  let lastT: number | null = null;

  const send = (): boolean => {
    const ix = Math.trunc(ax + Math.sign(ax) * EPS);
    const iy = Math.trunc(ay + Math.sign(ay) * EPS);
    if (ix === 0 && iy === 0) return false; // keep the remainder for the next batch
    ax -= ix;
    ay -= iy;
    o.send(ix, iy);
    return true;
  };
  // one send per frame: a frame that had something to send is followed by another, an empty one ends the pacing
  const nextFrame = () => {
    has = true;
    handle = schedule(() => { has = false; handle = null; if (send()) nextFrame(); });
  };
  const clearTimer = () => {
    if (has) { cancel(handle); handle = null; has = false; }
  };
  const flush = () => {
    clearTimer();
    send();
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
      if (!has && send()) nextFrame();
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
