import { dropIndex } from './quick-reorder';

const r = (l: number, t: number) => ({ left: l, top: t, right: l + 10, bottom: t + 10 });

describe('dropIndex', () => {
  it('returns the rectangle containing the point, else the nearest centre, else -1 for an empty list', () => {
    const rects = [r(0, 0), r(20, 0), r(0, 20)];
    expect(dropIndex(25, 5, rects)).toBe(1);
    expect(dropIndex(5, 25, rects)).toBe(2);
    expect(dropIndex(14, 4, rects)).toBe(0);   // gap, nearer the first centre
    expect(dropIndex(18, 4, rects)).toBe(1);   // gap, nearer the second
    expect(dropIndex(100, 100, rects)).toBe(1); // far away: nearest centre
    expect(dropIndex(1, 1, [])).toBe(-1);
  });
});
