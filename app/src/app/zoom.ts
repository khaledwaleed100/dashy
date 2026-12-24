/**
 * Pan and pinch-zoom maths for one picture in a box. Pure TypeScript: the only clock is the events' own `t`.
 * Coordinates are CSS pixels from the box's top-left corner. Scale 1 is "fit"; the view places the fitted picture with
 * `translate(x, y) scale(scale)` and transform-origin 0 0. A lost `up` is the page's job: see `clear()`.
 */
export type View = { scale: number; x: number; y: number };
export type Size = { w: number; h: number };
export type ZoomEvent = { id: number; x: number; y: number; t?: number };

export interface Zoom {
  view(): View;
  /** The picture's size at scale 1. */
  fitted(): Size;
  pointerDown(e: ZoomEvent): void;
  pointerMove(e: ZoomEvent): void;
  pointerUp(e: ZoomEvent): void;
  pointerCancel(e: ZoomEvent): void;
  /** Forgets every finger (a lift was lost); the view stays. */
  clear(): void;
  /** A new picture: back to fit. */
  reset(box: Size, content: Size): void;
  /** Zoomed in: moves the least that brings this point of the picture (0 to 1 each way) a quarter of the box inside the edges. */
  reveal(x: number, y: number): void;
  /** The box changed size: keep the zoom and the centre point, stay inside the edges. */
  setBox(box: Size): void;
}

const TAP_MS = 300; // longest press that is a tap, and longest gap between the two taps of a double tap
const TAP_SLOP = 10;
const DOUBLE_DIST = 30;
const DOUBLE_SCALE = 2.5;

export function createZoom(o: { min?: number; max?: number } = {}): Zoom {
  const min = o.min ?? 1, max = o.max ?? 6;
  let box: Size = { w: 0, h: 0 }, content: Size = { w: 0, h: 0 };
  let v: View = { scale: 1, x: 0, y: 0 };
  const pts = new Map<number, { x: number; y: number }>();
  let tap: { id: number; x: number; y: number; t: number } | null = null; // the finger that may still turn out to be a tap
  let last: { x: number; y: number; t: number } | null = null; // the previous tap

  const fitted = (): Size => {
    const k = box.w > 0 && box.h > 0 && content.w > 0 && content.h > 0 ? Math.min(box.w / content.w, box.h / content.h) : 0;
    return { w: content.w * k, h: content.h * k };
  };
  // smaller than the box: centred; bigger: no empty space past either edge
  const axis = (at: number, size: number, room: number) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at)));
  const clamp = () => {
    const f = fitted();
    v = { scale: v.scale, x: axis(v.x, f.w * v.scale, box.w), y: axis(v.y, f.h * v.scale, box.h) };
  };
  /** Changes the scale so the picture point that was under `from` is under `to`. */
  const zoomTo = (scale: number, from: { x: number; y: number }, to: { x: number; y: number }) => {
    const s = Math.min(max, Math.max(min, scale));
    v = { scale: s, x: to.x - ((from.x - v.x) / v.scale) * s, y: to.y - ((from.y - v.y) / v.scale) * s };
    clamp();
  };
  const pair = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  return {
    view: () => ({ ...v }),
    fitted,
    pointerDown(e) {
      pts.set(e.id, { x: e.x, y: e.y });
      if (pts.size === 1) tap = { id: e.id, x: e.x, y: e.y, t: e.t ?? Date.now() };
      else { tap = null; last = null; }
    },
    pointerMove(e) {
      const p = pts.get(e.id);
      if (!p) return;
      if (tap?.id === e.id && Math.hypot(e.x - tap.x, e.y - tap.y) > TAP_SLOP) { tap = null; last = null; }
      if (pts.size === 1) {
        v = { scale: v.scale, x: v.x + e.x - p.x, y: v.y + e.y - p.y };
        p.x = e.x; p.y = e.y;
        clamp();
        return;
      }
      const before = pair();
      p.x = e.x; p.y = e.y;
      const after = pair(); // the first two fingers only; a third moves nothing
      zoomTo(before.d > 0 ? v.scale * (after.d / before.d) : v.scale, before, after);
    },
    pointerUp(e) {
      if (!pts.delete(e.id) || tap?.id !== e.id) return;
      const t = e.t ?? Date.now(), quick = t - tap.t <= TAP_MS;
      tap = null;
      if (!quick) { last = null; return; }
      if (last && t - last.t <= TAP_MS && Math.hypot(e.x - last.x, e.y - last.y) <= DOUBLE_DIST) {
        last = null;
        zoomTo(v.scale > 1.01 ? 1 : DOUBLE_SCALE, e, e);
      } else last = { x: e.x, y: e.y, t };
    },
    pointerCancel(e) {
      if (pts.delete(e.id)) { tap = null; last = null; }
    },
    clear() { pts.clear(); tap = null; },
    reset(b, c) {
      box = { ...b }; content = { ...c };
      v = { scale: 1, x: 0, y: 0 };
      last = null;
      clamp();
    },
    reveal(x, y) {
      if (v.scale <= 1.01) return;
      const f = fitted();
      const into = (at: number, room: number) => Math.max(0, room / 4 - at) - Math.max(0, at - (room * 3) / 4);
      v = { scale: v.scale, x: v.x + into(v.x + x * f.w * v.scale, box.w), y: v.y + into(v.y + y * f.h * v.scale, box.h) };
      clamp();
    },
    setBox(b) {
      if (!(b.w > 0 && b.h > 0)) return; // hidden or not laid out: nothing to learn from it
      const f = fitted();
      // the picture point in the middle of the box stays in the middle (rotation)
      const mid = f.w > 0 ? { x: (box.w / 2 - v.x) / v.scale / f.w, y: (box.h / 2 - v.y) / v.scale / f.h } : null;
      box = { ...b };
      if (mid) {
        const g = fitted();
        v = { scale: v.scale, x: b.w / 2 - mid.x * g.w * v.scale, y: b.h / 2 - mid.y * g.h * v.scale };
      }
      clamp();
    },
  };
}
