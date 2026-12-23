import { busiest, clock, nearest, parseHistory, segments, when, type Point } from './history-util';

const MIN = 60_000;
const p = (t: number, cpu = 10, top: string | null = null): Point => [t, cpu, null, null, null, 40, null, top];

describe('history-util', () => {
  it('segments splits where the gap exceeds 1.5 steps', () => {
    const a = p(0), b = p(MIN), c = p(2.5 * MIN), d = p(5 * MIN);
    expect(segments([a, b, c, d], MIN)).toEqual([[a, b, c], [d]]);
    expect(segments([a], MIN)).toEqual([[a]]);
    expect(segments([], MIN)).toEqual([]);
  });

  it('busiest takes processor load of 50 or more, at least 15 minutes apart, highest first', () => {
    const list = [p(0, 60), p(5 * MIN, 90), p(20 * MIN, 49), p(30 * MIN, 50), p(60 * MIN, 70)];
    expect(busiest(list).map((x) => x[1])).toEqual([90, 70, 50]);
    const many = Array.from({ length: 10 }, (_, i) => p(i * 20 * MIN, 80));
    expect(busiest(many)).toHaveLength(5);
    expect(busiest(many, 2)).toHaveLength(2);
    expect(busiest([p(0, 20)])).toEqual([]);
  });

  it('nearest finds the closest point', () => {
    const list = [p(0), p(10 * MIN), p(20 * MIN)];
    expect(nearest(list, 14 * MIN)).toBe(list[1]);
    expect(nearest(list, -5)).toBe(list[0]);
    expect(nearest(list, 99 * MIN)).toBe(list[2]);
    expect(nearest([], 0)).toBeNull();
  });

  it('labels times by the local clock, saying Yesterday across midnight', () => {
    const before = new Date(2026, 11, 22, 23, 59).getTime(), after = new Date(2026, 11, 23, 0, 0).getTime();
    expect(clock(before)).toMatch(/11:59|23:59/);
    expect(when(before, after)).toBe(`Yesterday ${clock(before)}`);
    expect(when(after, after)).toBe(clock(after));
    // a clock change (spring forward) moves the label, not the point
    const t = new Date(2026, 2, 29, 0, 30).getTime();
    expect(clock(t + 3 * 3_600_000)).toBe(new Date(t + 3 * 3_600_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  });

  it('parseHistory keeps only sound points, in order', () => {
    const good: Point = [MIN * 2, 5, 60, 7, null, 40, 80, 'chrome'];
    const r = parseHistory({ step: MIN, points: [p(MIN), 'x', [1, 2], good, p(MIN), [3 * MIN, 500, null, null, null, 1, null, null], [4 * MIN, 1, null, null, null, 1, null, 7], [NaN, 1, null, null, null, 1, null, null]] });
    expect(r).toEqual({ step: MIN, points: [p(MIN), good] });
    expect(parseHistory({ step: MIN, points: Array.from({ length: 900 }, (_, i) => p((i + 1) * MIN)) })!.points).toHaveLength(360);
    for (const bad of [null, 5, {}, { step: 0, points: [] }, { step: MIN, points: 'x' }, { step: 1e12, points: [] }]) expect(parseHistory(bad)).toBeNull();
  });
});
