// The laptop's history.get answer (agent/src/history.ts) and what the History page needs from it.
export type Point = [t: number, cpu: number, cpuTemp: number | null, gpu: number | null, gpuTemp: number | null, ram: number, battery: number | null, top: string | null];
export interface Day { step: number; points: Point[] }

const MAX_POINTS = 360, BUSY = 50, APART = 15 * 60_000;

const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
const orNull = (v: unknown, lo: number, hi: number) => v === null || within(v, lo, hi);
const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 8 && within(p[0], 1, 1e14) && within(p[1], 0, 100) &&
  orNull(p[2], -50, 200) && orNull(p[3], 0, 100) && orNull(p[4], -50, 200) && within(p[5], 0, 100) && orNull(p[6], 0, 100) &&
  (p[7] === null || (typeof p[7] === 'string' && p[7].length <= 200));

/** The answer is not trusted: null if it isn't one at all; unsound or out-of-order points are dropped. */
export function parseHistory(data: unknown): Day | null {
  const d = data as { step?: unknown; points?: unknown } | null;
  if (!d || !within(d.step, 60_000, 3_600_000) || !Array.isArray(d.points)) return null;
  const points: Point[] = [];
  for (const p of d.points.slice(-MAX_POINTS)) if (isPoint(p) && p[0] > (points.at(-1)?.[0] ?? 0)) points.push(p);
  return { step: d.step as number, points };
}

/** Runs of points with no hole in them: a gap longer than 1.5 steps starts a new one. */
export function segments(points: Point[], step: number): Point[][] {
  const out: Point[][] = [];
  for (const p of points) {
    const run = out.at(-1);
    if (run && p[0] - run.at(-1)![0] <= 1.5 * step) run.push(p); else out.push([p]);
  }
  return out;
}

/** The highest processor loads of 50% or more, at least 15 minutes apart. */
export function busiest(points: Point[], max = 5): Point[] {
  const out: Point[] = [];
  for (const p of points.filter((x) => x[1] >= BUSY).sort((a, b) => b[1] - a[1])) {
    if (out.length >= max) break;
    if (out.every((q) => Math.abs(q[0] - p[0]) >= APART)) out.push(p);
  }
  return out;
}

export const nearest = (points: Point[], t: number): Point | null =>
  points.reduce<Point | null>((best, p) => (best && Math.abs(best[0] - t) <= Math.abs(p[0] - t) ? best : p), null);

export const clock = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** A time within the last day, seen from `now`. */
export const when = (t: number, now: number): string => (new Date(t).toDateString() === new Date(now).toDateString() ? clock(t) : `Yesterday ${clock(t)}`);
