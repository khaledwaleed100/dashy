import { readFileSync, statSync } from 'node:fs';
import { open as openFile, rename, rm } from 'node:fs/promises';
import type { Reading } from './collect.ts';

// The last 24 hours, one point a minute. t is the start of the minute (wall clock); points only ever go forward.
export type Point = [t: number, cpu: number, cpuTemp: number | null, gpu: number | null, gpuTemp: number | null, ram: number, battery: number | null, top: string | null];

const MIN = 60_000, DAY = 86_400_000, MAX_POINTS = 1440, MAX_SENT = 360, MAX_FILE = 5 * 1024 * 1024;
const SLACK = 120_000; // the wall clock may go back this far before newer points count as "in the future"

const minute = (t: number) => Math.floor(t / MIN) * MIN;
const present = (v: (number | null)[]) => v.filter((x): x is number => x !== null);
const mean = (v: number[]) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);
const highest = (v: number[]) => (v.length ? Math.max(...v) : null);

// Several samples (or minutes) as one point: average loads, highest temperatures, last battery level, and the
// program of the busiest one that has a program.
function merge(t: number, list: Point[]): Point {
  const busiest = list.filter((p) => p[7] !== null).reduce<Point | null>((a, p) => (a && a[1] >= p[1] ? a : p), null);
  return [t, mean(list.map((p) => p[1]))!, highest(present(list.map((p) => p[2]))), mean(present(list.map((p) => p[3]))),
    highest(present(list.map((p) => p[4]))), mean(list.map((p) => p[5]))!, present(list.map((p) => p[6])).at(-1) ?? null, busiest?.[7] ?? null];
}

// What the file holds is not trusted: it may be damaged, edited by hand or from a clock that was wrong.
const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
const orNull = (v: unknown, lo: number, hi: number) => v === null || within(v, lo, hi);
const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 8 && Number.isFinite(p[0]) && within(p[1], 0, 100) &&
  orNull(p[2], -50, 200) && orNull(p[3], 0, 100) && orNull(p[4], -50, 200) && within(p[5], 0, 100) && orNull(p[6], 0, 100) &&
  (p[7] === null || (typeof p[7] === 'string' && p[7].length <= 200));

// every valid point of the file, in order, whatever its age
function restore(data: unknown): Point[] {
  const list = (data as { points?: unknown } | null)?.points;
  if (!Array.isArray(list)) return [];
  const byMinute = new Map<number, Point>();
  for (const p of list.filter(isPoint)) {
    byMinute.set(minute(p[0]), [minute(p[0]), p[1], p[2], p[3], p[4], p[5], p[6], p[7]]);
  }
  return [...byMinute.values()].sort((a, b) => a[0] - b[0]).slice(-MAX_POINTS);
}

// two runs of points as one, in order; where both have a minute, the newer recording wins
const combine = (older: Point[], newer: Point[]) => [...new Map([...older, ...newer].map((p) => [p[0], p])).values()].sort((a, b) => a[0] - b[0]);
const lastDay = (list: Point[], now: number) => list.filter((p) => p[0] > now - DAY && p[0] <= now + SLACK).slice(-MAX_POINTS);

export function createHistory(d: { now: () => number; mono?: () => number; load?: () => unknown; save?: (points: Point[]) => Promise<void> }) {
  const mono = d.mono ?? (() => performance.now());
  let points: Point[] = []; // recorded by this run, after what was loaded
  let open: { t: number; samples: Point[] } | null = null;
  const current = () => (open ? [merge(open.t, open.samples)] : []);

  // Saved points newer than "now" mean the clock is wrong (or was). Until it looks right they are kept aside and the file is
  // left alone, so that a wrong clock at start cannot erase the saved day.
  let held: Point[] | null = null;
  const loadedAt = mono();
  let seen = { t: d.now(), mono: loadedAt };
  try {
    const saved = restore(d.load?.()), now = d.now();
    if (saved.length && saved[saved.length - 1][0] > now + SLACK) held = saved;
    else points = lastDay(saved, now);
  } catch { /* start empty */ }

  const settle = (now: number) => {
    if (!held) return;
    const m = mono(), jump = now - seen.t - (m - seen.mono);
    seen = { t: now, mono: m };
    if (jump > SLACK) { // the clock was put forward: what this run recorded moves with it
      const moved = (p: Point): Point => [minute(p[0] + jump), p[1], p[2], p[3], p[4], p[5], p[6], p[7]];
      points = points.map(moved);
      if (open) open = { t: minute(open.t + jump), samples: open.samples.map(moved) };
    }
    if (now < held[held.length - 1][0] - SLACK && m - loadedAt < DAY) return;
    const all = lastDay(combine(held, points), now);
    points = open ? all.filter((p) => p[0] < open!.t) : all;
    held = null;
  };
  let saving: Promise<void> = Promise.resolve(), warned = false;

  return {
    add(r: Reading, top: string | null = null): void {
      settle(r.t);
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
      for (const p of combine(held ?? [], [...points, ...current()])) {
        if (p[0] < first || p[0] > now + SLACK) continue;
        const t = Math.floor(p[0] / step) * step;
        const b = buckets.get(t);
        if (b) b.push(p); else buckets.set(t, [p]);
      }
      return { step, points: [...buckets].map(([t, list]) => merge(t, list)).slice(-count) };
    },

    // Writes what there is now, one write at a time. Never rejects: history carries on in memory.
    flush(): Promise<void> {
      saving = saving.then(() => {
        settle(d.now());
        return held ? undefined : d.save?.([...points, ...current()].slice(-MAX_POINTS));
      }).catch((e) => {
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
      try {
        if (statSync(path).size > MAX_FILE) {
          console.warn(`[${new Date().toLocaleTimeString()}] the history file is over 5 MB and was not read`);
          return null;
        }
        return JSON.parse(readFileSync(path, 'utf8'));
      } catch { return null; } // missing or damaged
    },
    async save(points: Point[]): Promise<void> {
      const tmp = `${path}.tmp`;
      try {
        const fh = await openFile(tmp, 'w');
        try {
          await fh.writeFile(JSON.stringify({ v: 1, points }));
          await fh.sync(); // on disk before it takes the name, or a power cut could leave an empty history
        } finally { await fh.close(); }
        await rename(tmp, path);
      } catch (e) {
        await rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    },
  };
}
