/**
 * Touchpad gesture recogniser: raw pointer events in, pointer actions out.
 * Pure TypeScript, no timers (event timestamps only), so it is tested with scripted sequences.
 * Recovering from a lost `up` is the PAGE's job, not this file's: on `pointerdown`, if `e.isPrimary` is true and the
 * page's own set of tracked pointer ids is not empty, the page calls `reset()` and clears its set (a primary touch means
 * no other touch is active, so every tracked id is stale). The page must NOT call `reset()` on every first pointerdown:
 * it erases the tap memory that tap-then-drag needs. (A repeated `down` for the same id is handled here: abort and restart.)
 * Coordinates are CSS pixels; the recogniser emits raw pixel deltas (speed is applied by the move batcher).
 */
export type PadEvent = { type: 'down' | 'move' | 'up' | 'cancel'; id: number; x: number; y: number; t: number };

export type PadAction =
  | { a: 'move'; dx: number; dy: number }
  | { a: 'scroll'; dx: number; dy: number }
  | { a: 'click'; b: 'left' | 'right' }
  | { a: 'down'; b: 'left' }
  | { a: 'up'; b: 'left' };

export interface GestureOptions {
  tapMs?: number; // longest press that still counts as a tap
  slop?: number; // finger jitter allowed before it counts as movement
  dragHoldMs?: number; // after a tap, touching again within this window starts a drag
  scrollStep?: number; // px of two-finger travel per scroll notch
}

export interface Gestures {
  feed(e: PadEvent): void;
  reset(): void;
}

type Pt = { sx: number; sy: number; x: number; y: number; lx: number; ly: number };
type Mode = 'idle' | 'one' | 'two' | 'dead'; // dead: three fingers, or a lifted two-finger gesture; inert until every finger is up

export function createGestures(emit: (a: PadAction) => void, opts: GestureOptions = {}): Gestures {
  const tapMs = opts.tapMs ?? 220;
  const slop = opts.slop ?? 6;
  const dragHoldMs = opts.dragHoldMs ?? 350;
  const step = opts.scrollStep && opts.scrollStep > 0 ? opts.scrollStep : 14;

  const pts = new Map<number, Pt>();
  let mode: Mode = 'idle';
  let startT = 0; // when the first finger of this gesture landed
  let triple = false; // three or more fingers were down: inert until every finger is up
  let secondT = 0; // when the second finger landed (two-finger tap window)
  let moved = false; // any finger left its slop circle
  let dragCand = false; // this touch began within dragHoldMs of a tap
  let dragging = false; // left button is held down
  let lastTapUp: number | null = null;
  let lcx = 0; // two-finger centroid last accounted for
  let lcy = 0;
  let accX = 0; // two-finger travel not yet turned into notches
  let accY = 0;
  let totX = 0; // signed two-finger centroid travel since the second finger landed (for the dominant axis)
  let totY = 0;
  const dirty = new Set<number>(); // fingers that moved since the last two-finger accounting
  const DOUBLE_HOLD_MS = 500; // longest still touch, after a tap, that still counts as the second click of a double click
  const TWO_CAP_MS = 350; // overall cap from the first finger landing for a two-finger tap

  const endDrag = () => {
    if (dragging) { dragging = false; emit({ a: 'up', b: 'left' }); }
  };
  const clear = () => {
    pts.clear();
    mode = 'idle';
    moved = false;
    dragCand = false;
    accX = 0;
    accY = 0;
    totX = 0;
    totY = 0;
    dirty.clear();
    triple = false;
  };
  const abort = () => {
    endDrag();
    clear();
    lastTapUp = null;
  };
  const centroid = () => {
    let x = 0, y = 0;
    for (const p of pts.values()) { x += p.x; y += p.y; }
    return { x: x / pts.size, y: y / pts.size };
  };
  const num = (e: PadEvent) => Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.t);
  const known = (e: PadEvent) => !!e && typeof e.id === 'number';

  function down(e: PadEvent): void {
    // A repeated down for a known finger means we missed its lift: start over with this finger.
    if (pts.has(e.id)) { abort(); }
    pts.set(e.id, { sx: e.x, sy: e.y, x: e.x, y: e.y, lx: e.x, ly: e.y });
    if (pts.size === 1) {
      mode = 'one';
      startT = e.t;
      moved = false;
      dragging = false;
      dragCand = lastTapUp !== null && e.t - lastTapUp >= 0 && e.t - lastTapUp <= dragHoldMs;
      lastTapUp = null;
    } else if (pts.size === 2 && mode === 'one') {
      endDrag(); // a second finger ends a drag: release the button first
      dragCand = false;
      mode = 'two';
      secondT = e.t;
      const c = centroid();
      lcx = c.x; lcy = c.y;
      accX = 0; accY = 0; totX = 0; totY = 0; dirty.clear();
    } else if (pts.size === 2 && mode === 'dead' && !triple) {
      // one finger of a two-finger gesture lifted and a finger landed again (resting thumb + repeated strokes):
      // scroll again; never a tap (startT = -Infinity fails the tap cap)
      mode = 'two';
      startT = -Infinity;
      secondT = e.t;
      moved = false;
      for (const q of pts.values()) { q.sx = q.x; q.sy = q.y; q.lx = q.x; q.ly = q.y; }
      const c = centroid();
      lcx = c.x; lcy = c.y;
      accX = 0; accY = 0; totX = 0; totY = 0; dirty.clear();
    } else {
      endDrag();
      dragCand = false;
      mode = 'dead';
      if (pts.size >= 3) triple = true;
    }
  }

  function move(e: PadEvent): void {
    const p = pts.get(e.id);
    if (!p) return;
    p.x = e.x; p.y = e.y;
    if (mode === 'one') {
      if (!moved) {
        if (Math.hypot(p.x - p.sx, p.y - p.sy) <= slop) return; // jitter
        moved = true;
      }
      const dx = p.x - p.lx, dy = p.y - p.ly;
      p.lx = p.x; p.ly = p.y;
      if (moved && dragCand && !dragging) {
        // Drag start: a slop-sized part of the crossing move goes out BEFORE `down left`, so the pointer has already
        // left Windows' small double-click area and tap-then-drag is not taken for a double click; the REST follows
        // after it. The grab point shifts by at most the slop, and the total travel still equals the finger movement.
        const len = Math.hypot(dx, dy);
        const k = len > slop ? slop / len : 1;
        const fx = dx * k, fy = dy * k;
        if (fx !== 0 || fy !== 0) emit({ a: 'move', dx: fx, dy: fy });
        dragging = true;
        emit({ a: 'down', b: 'left' });
        const rx = dx - fx, ry = dy - fy;
        if (rx !== 0 || ry !== 0) emit({ a: 'move', dx: rx, dy: ry });
      } else if (dx !== 0 || dy !== 0) emit({ a: 'move', dx, dy });
    } else if (mode === 'two') {
      if (!moved) {
        for (const q of pts.values()) if (Math.hypot(q.x - q.sx, q.y - q.sy) > slop) moved = true;
        if (!moved) return;
      }
      // Fingers report one at a time: account only once every finger has reported since the last accounting
      // (or one reports twice), so a symmetric pinch's transient centroid shift never scrolls.
      if (!dirty.has(e.id)) {
        dirty.add(e.id);
        if (dirty.size < pts.size) return;
      }
      dirty.clear();
      const c = centroid();
      // natural scrolling: the page follows the fingers (fingers up -> page down, fingers left -> page right)
      const cdx = c.x - lcx, cdy = c.y - lcy;
      lcx = c.x; lcy = c.y;
      totX += cdx; totY += cdy;
      // lock to the dominant axis so sideways drift never scrolls sideways (and vice versa)
      if (Math.abs(totY) >= Math.abs(totX)) accY -= cdy; else accX -= cdx;
      const nx = Math.trunc(accX / step);
      const ny = Math.trunc(accY / step);
      if (nx !== 0 || ny !== 0) {
        accX -= nx * step;
        accY -= ny * step;
        emit({ a: 'scroll', dx: nx || 0, dy: ny || 0 });
      }
    }
  }

  function up(e: PadEvent): void {
    if (!pts.has(e.id)) return; // unknown finger: ignore, never disturb a live gesture
    if (Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.t)) move({ ...e, type: 'move' }); // final position counts before tap vs move is decided
    pts.delete(e.id);
    if (mode === 'one') {
      if (dragging) { dragging = false; emit({ a: 'up', b: 'left' }); }
      else if (!moved && (e.t - startT <= tapMs || (dragCand && e.t - startT <= DOUBLE_HOLD_MS))) {
        emit({ a: 'click', b: 'left' });
        lastTapUp = dragCand ? null : e.t;
      }
      clear();
    } else if (mode === 'two') {
      if (!moved && e.t - secondT <= tapMs && e.t - startT <= TWO_CAP_MS) emit({ a: 'click', b: 'right' }); // exactly one: the mode is dead afterwards
      mode = 'dead';
      if (pts.size === 0) clear();
    } else if (pts.size === 0) {
      clear();
    }
  }

  return {
    feed(e) {
      if (!known(e)) return;
      // Only down/move need valid coordinates: a bad `up`/`cancel` must still release a held drag.
      if (e.type === 'down') { if (num(e)) down(e); }
      else if (e.type === 'move') { if (num(e)) move(e); }
      else if (e.type === 'up') up(e);
      // NOTE: browsers fire `lostpointercapture` after every normal pointerup; the page must NOT map it to `cancel`.
      else if (e.type === 'cancel') { if (pts.has(e.id)) abort(); }
    },
    reset: abort,
  };
}
