import { appendFileSync, writeFileSync } from 'node:fs';
import { KEYS, MODS, type KeyId } from './protocol.ts';

// Remote input (touchpad, keyboard, presentation remote). move/scroll/button are fire-and-forget;
// key/text are async so the hub can keep them in order.
export type InputSink = {
  move(dx: number, dy: number): void;
  scroll(dx: number, dy: number): void;
  button(b: 'left' | 'right', down: boolean): void;
  key(key: KeyId, mods: string[]): Promise<void>;
  text(s: string): Promise<void>;
  releaseAll(): Promise<void>;
};
export type InputHub = {
  fast(m: unknown, from?: unknown): void;
  key(a: { key: unknown; mods?: unknown }): Promise<void>;
  text(t: unknown): Promise<void>;
  click(a: { b: unknown; double?: unknown }): Promise<void>;
  release(): Promise<void>;
};

const NOKEY = 'Which key?', BADKEY = "That key isn't allowed.", BADMODS = 'Which modifier keys?', EMPTY = 'Type something first.', LONG = "That's too much to type at once.", BADBTN = 'Which button?', BUSY = "The laptop can't keep up with typing — wait a moment.";
const CANCELLED = 'Typing was cancelled.', NOKEYRESP = "The laptop didn't respond to that key press.", NOTYPERESP = "The laptop didn't respond to that typing.";
// Text length is counted in UTF-16 units (String.length); the phone must count the same way.
const MAX_TEXT = 500, FLOOD = 300;
const keySet = new Set<string>(KEYS), modSet = new Set<string>(MODS);

// Whole numbers only, clamped to +-lim; anything else is rejected (null).
const delta = (v: unknown, lim: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-lim, Math.min(lim, Math.round(v))) + 0 : null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const button = (v: unknown): v is 'left' | 'right' => v === 'left' || v === 'right';

export function createInput(o: { sink: InputSink; now?: () => number; queueMax?: number; opTimeoutMs?: number; timers?: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void } }): InputHub {
  const { sink, now = Date.now, queueMax = 200, opTimeoutMs = 4500, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) } } = o;
  const SHARED = {};
  const objs = new WeakMap<object, { s: number; n: number }>(), prims = new Map<unknown, { s: number; n: number }>();
  const allow = (from: unknown): boolean => {
    const key = from === undefined ? SHARED : from;
    const obj = typeof key === 'object' && key !== null || typeof key === 'function';
    let w = obj ? objs.get(key as object) : prims.get(key);
    const sec = Math.floor(now() / 1000);
    if (!w) { w = { s: sec, n: 0 }; if (obj) objs.set(key as object, w); else prims.set(key, w); }
    if (w.s !== sec) { w.s = sec; w.n = 0; }
    if (prims.size > 64) for (const [k, v] of prims) if (v.s < sec - 2) prims.delete(k); // old windows of primitive `from` keys
    return ++w.n <= FLOOD;
  };
  // key/text/click run one after another, in call order; a failure only fails its own caller.
  // An operation the sink never settles times out so it cannot wedge the chain; release() cancels
  // operations queued before it that have not started (the one in flight may finish).
  let tail: Promise<unknown> = Promise.resolve(), pending = 0, epoch = 0;
  const enqueue = (fn: () => Promise<void>, timeoutMsg: string): Promise<void> => {
    if (pending >= queueMax) return Promise.reject(new Error(BUSY));
    pending++;
    const mine = epoch;
    const run = tail.then(() => {
      if (mine !== epoch) throw new Error(CANCELLED);
      return new Promise<void>((res, rej) => {
        const h = timers.set(() => rej(new Error(timeoutMsg)), opTimeoutMs);
        let p: Promise<void>;
        try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
        p.then(() => { timers.clear(h); res(); }, (e) => { timers.clear(h); rej(e); });
      });
    });
    tail = run.then(() => { pending--; }, () => { pending--; });
    return run;
  };
  return {
    fast(m, from) {
      if (!isObj(m)) return;
      const { type, k, dx: rx, dy: ry, b, down } = m; // each field read exactly once
      if (type !== 'in' || (k !== 'btn' && !allow(from))) return; // a button message is never dropped: a lost button-up leaves the button down
      if (k === 'move' || k === 'scroll') {
        const lim = k === 'move' ? 1000 : 50, dx = delta(rx, lim), dy = delta(ry, lim);
        if (dx === null || dy === null) return;
        if (k === 'move') sink.move(dx, dy); else sink.scroll(dx, dy);
      } else if (k === 'btn') {
        if (button(b) && typeof down === 'boolean') sink.button(b, down);
      }
    },
    async key(a) {
      const { key, mods: rawMods } = a;
      const mods = Array.isArray(rawMods) ? Array.from(rawMods as unknown[]) : rawMods; // snapshot
      if (typeof key !== 'string' || key === '') throw new Error(NOKEY);
      if (!keySet.has(key)) throw new Error(BADKEY);
      let ms: string[] = [];
      if (mods !== undefined) {
        if (!Array.isArray(mods) || mods.length > MODS.length || !mods.every((x) => typeof x === 'string' && modSet.has(x)) || new Set(mods).size !== mods.length) throw new Error(BADMODS);
        ms = mods as string[];
      }
      return enqueue(() => sink.key(key as KeyId, ms), NOKEYRESP);
    },
    async text(t) {
      if (typeof t !== 'string' || t === '') throw new Error(EMPTY);
      if (t.length > MAX_TEXT) throw new Error(LONG);
      return enqueue(() => sink.text(t), NOTYPERESP);
    },
    async click(a) {
      const { b, double } = a;
      if (!button(b)) throw new Error(BADBTN);
      const n = double === true ? 2 : 1;
      return enqueue(async () => { for (let i = 0; i < n; i++) { try { sink.button(b, true); } finally { sink.button(b, false); } } }, NOKEYRESP);
    },
    release() { epoch++; return sink.releaseAll(); },
  };
}

// In-memory stand-in for development and non-Windows machines; `log` records every call in order.
export function fakeInputSink(): InputSink & { log: unknown[] } {
  const log: unknown[] = [];
  return {
    log,
    move: (dx, dy) => { log.push(['move', dx, dy]); },
    scroll: (dx, dy) => { log.push(['scroll', dx, dy]); },
    button: (b, down) => { log.push(['button', b, down]); },
    key: async (k, m) => { log.push(['key', k, m]); },
    text: async (s) => { log.push(['text', s]); },
    releaseAll: async () => { log.push(['releaseAll']); },
  };
}

// Wraps a sink so every call is also appended as one JSON line to `file` (end-to-end checks).
// A missing or unwritable file is ignored: logging must never break input.
export function loggingSink(inner: InputSink, file: string): InputSink {
  try { writeFileSync(file, ''); } catch { /* ignore */ } // stale lines from an earlier run must not satisfy a check
  const w = (...a: unknown[]) => { try { appendFileSync(file, JSON.stringify(a) + '\n'); } catch { /* ignore */ } };
  return {
    move: (dx, dy) => { w('move', dx, dy); inner.move(dx, dy); },
    scroll: (dx, dy) => { w('scroll', dx, dy); inner.scroll(dx, dy); },
    button: (b, down) => { w('button', b, down); inner.button(b, down); },
    key: (k, m) => { w('key', k, m); return inner.key(k, m); },
    text: (s) => { w('text', s); return inner.text(s); },
    releaseAll: () => { w('releaseAll'); return inner.releaseAll(); },
  };
}
