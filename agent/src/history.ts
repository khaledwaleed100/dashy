import { readFileSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import type { Reading } from './collect.ts';

// The last 24 hours, one point a minute. t is the start of the minute (wall clock); points only ever go forward.
export type Point = [t: number, cpu: number, cpuTemp: number | null, gpu: number | null, gpuTemp: number | null, ram: number, battery: number | null, top: string | null];

const MIN = 60_000, DAY = 86_400_000, MAX_POINTS = 1440, MAX_SENT = 360;
const SLACK = 120_000; // the wall clock may go back this far before newer points count as "in the future"

const minute = (t: number) => Math.floor(t / MIN) * MIN;
const present = (v: (number | null)[]) => v.filter((x): x is number => x !== null);
const mean = (v: number[]) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);
const highest = (v: number[]) => (v.length ? Math.max(...v) : null);

// Several samples (or minutes) as one point: average loads, highest temperatures, last battery level, and the
// program of the busiest one (with namedOnly, of the busiest one that had its program looked up).
function merge(t: number, list: Point[], namedOnly: boolean): Point {
  const busiest = (namedOnly ? list.filter((p) => p[7] !== null) : list).reduce<Point | null>((a, p) => (a && a[1] >= p[1] ? a : p), null);
  return [t, mean(list.map((p) => p[1]))!, highest(present(list.map((p) => p[2]))), mean(present(list.map((p) => p[3]))),
    highest(present(list.map((p) => p[4]))), mean(list.map((p) => p[5]))!, present(list.map((p) => p[6])).at(-1) ?? null, busiest?.[7] ?? null];
}

// What the file holds is not trusted: it may be damaged, edited by hand or from a clock that was wrong.
const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
const orNull = (v: unknown, lo: number, hi: number) => v === null || within(v, lo, hi);
const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 8 && Number.isFinite(p[0]) && within(p[1], 0, 100) &&
  orNull(p[2], -50, 200) && orNull(p[3], 0, 100) && orNull(p[4], -50, 200) && within(p[5], 0, 100) && orNull(p[6], 0, 100) &&
  (p[7] === null || (typeof p[7] === 'string' && p[7].length <= 200));

function restore(data: unknown, now: number): Point[] {
  const list = (data as { points?: unknown } | null)?.points;
  if (!Array.isArray(list)) return [];
  const byMinute = new Map<number, Point>();
  for (const p of list.filter(isPoint)) {
    if (p[0] <= now + SLACK && p[0] > now - DAY) byMinute.set(minute(p[0]), [minute(p[0]), p[1], p[2], p[3], p[4], p[5], p[6], p[7]]);
  }
  return [...byMinute.values()].sort((a, b) => a[0] - b[0]).slice(-MAX_POINTS);
}

export function createHistory(d: { now: () => number; load?: () => unknown; save?: (points: Point[]) => Promise<void> }) {
  let points: Point[] = [];
  try { points = restore(d.load?.(), d.now()); } catch { /* start empty */ }
  let open: { t: number; samples: Point[] } | null = null;
  const current = () => (open ? [merge(open.t, open.samples, true)] : []);
  let saving: Promise<void> = Promise.resolve(), warned = false;

  return {
    add(r: Reading, top: string | null = null): void {
      while (points.length && points[points.length - 1][0] > r.t + SLACK) points.pop();
      if (open && open.t > r.t + SLACK) open = null;
      const t = minute(r.t);
      if (open && t > open.t) {
        points.push(...current());
        if (points.length > MAX_POINTS) points.shift();
        open = null;
      }
      if (!open) {
        const last = points.at(-1);
        if (last && t < last[0]) return; // a clock put back a little: wait rather than go out of order
        // the same minute as a saved point (a restart): carry it on
        open = { t, samples: last && last[0] === t ? [points.pop()!] : [] };
      }
      open.samples.push([open.t, r.cpu, r.cpuTemp, r.gpu, r.gpuTemp, r.ram, r.battery?.percent ?? null, top]);
    },

    get(hours: 1 | 6 | 24): { step: number; points: Point[] } {
      const step = Math.max(MIN, (hours * 3_600_000) / MAX_SENT), count = (hours * 3_600_000) / step;
      const now = d.now(), first = (Math.floor(now / step) - count + 1) * step;
      const buckets = new Map<number, Point[]>();
      for (const p of [...points, ...current()]) {
        if (p[0] < first || p[0] > now + SLACK) continue;
        const t = Math.floor(p[0] / step) * step;
        const b = buckets.get(t);
        if (b) b.push(p); else buckets.set(t, [p]);
      }
      return { step, points: [...buckets].map(([t, list]) => merge(t, list, false)).slice(-count) };
    },

    // Writes what there is now, one write at a time. Never rejects: history carries on in memory.
    flush(): Promise<void> {
      saving = saving.then(() => d.save?.([...points, ...current()].slice(-MAX_POINTS))).catch((e) => {
        if (!warned) console.warn(`[${new Date().toLocaleTimeString()}] could not save the history: ${(e as Error).message}`);
        warned = true;
      });
      return saving;
    },
  };
}

export type History = ReturnType<typeof createHistory>;

export function fileHistoryStore(path: string) {
  return {
    load(): unknown {
      try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } // missing or damaged
    },
    async save(points: Point[]): Promise<void> {
      const tmp = `${path}.tmp`;
      try {
        await writeFile(tmp, JSON.stringify({ v: 1, points }));
        await rename(tmp, path);
      } catch (e) {
        await rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    },
  };
}
