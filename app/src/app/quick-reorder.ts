export type Box = { left: number; top: number; right: number; bottom: number };

/** The index of the rectangle the point is in, else the one whose centre is nearest; -1 for no rectangles. */
export function dropIndex(x: number, y: number, rects: Box[]): number {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i;
    const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
