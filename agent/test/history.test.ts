import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHistory, fileHistoryStore, type Point } from '../src/history.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { fakeHistory } from '../src/fakeStats.ts';
import type { Reading } from '../src/collect.ts';

const MIN = 60_000, HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 0, 10, 12, 0, 0);
const reading = (t: number, o: Partial<Reading> = {}): Reading =>
  ({ t, cpu: 10, cpuTemp: 50, gpu: 5, gpuTemp: 45, ram: 40, battery: { percent: 80, plugged: true }, ...o });
const clock = () => { let t = T0; return { now: () => t, set: (v: number) => { t = v; } }; };
const point = (t: number, o: { cpu?: number; temp?: number | null; top?: string | null } = {}): Point =>
  [t, o.cpu ?? 10, o.temp === undefined ? 50 : o.temp, 5, 45, 40, 80, o.top ?? null];

// readings at the given times, the clock following them
const feed = (h: ReturnType<typeof createHistory>, c: ReturnType<typeof clock>, t: number, o: Partial<Reading> = {}, top: string | null = null) => {
  c.set(t); h.add(reading(t, o), top);
};

test('a minute of readings becomes one point: average loads, highest temperatures, last battery, busiest program', () => {
  const c = clock(), h = createHistory({ now: c.now });
  feed(h, c, T0, { cpu: 20, cpuTemp: 60, gpu: 10, gpuTemp: 70, ram: 30, battery: { percent: 81, plugged: false } });
  feed(h, c, T0 + 15_000, { cpu: 90, cpuTemp: 95, gpu: null, gpuTemp: null, ram: 40 }, 'Blender');
  feed(h, c, T0 + 30_000, { cpu: 70, cpuTemp: null, gpu: 20, gpuTemp: 60, ram: 50 }, 'chrome');
  feed(h, c, T0 + 45_000, { cpu: 20, cpuTemp: 61, gpu: 30, gpuTemp: 61, ram: 40, battery: { percent: 79, plugged: false } });
  feed(h, c, T0 + MIN);
  const got = h.get(1);
  assert.equal(got.step, MIN);
  assert.deepEqual(got.points[0], [T0, 50, 95, 20, 70, 40, 79, 'Blender']);
  assert.equal(got.points.length, 2);
});

test('no temperature, graphics or battery stays null', () => {
  const c = clock(), h = createHistory({ now: c.now });
  feed(h, c, T0, { cpuTemp: null, gpu: null, gpuTemp: null, battery: null });
  assert.deepEqual(h.get(1).points, [[T0, 10, null, null, null, 40, null, null]]);
});

test('at most 1440 points are kept', async () => {
  const c = clock();
  let saved: Point[] = [];
  const h = createHistory({ now: c.now, save: async (p) => { saved = p; } });
  for (let i = 0; i < 1500; i++) feed(h, c, T0 + i * MIN);
  await h.flush();
  assert.equal(saved.length, 1440);
  assert.equal(saved[0][0], T0 + 60 * MIN);
});

test('6 hours is one point a minute, 360 at most; 24 hours is 4-minute steps that keep the peak and its program', () => {
  const c = clock(), h = createHistory({ now: c.now });
  for (let i = 0; i < 1440; i++) {
    const peak = i === 1001;
    feed(h, c, T0 + i * MIN, { cpu: peak ? 100 : 20, cpuTemp: peak ? 96 : 50 }, peak ? 'ffmpeg' : i === 1002 ? 'other' : null);
  }
  const six = h.get(6);
  assert.equal(six.step, MIN);
  assert.equal(six.points.length, 360);
  const day = h.get(24);
  assert.equal(day.step, 240_000);
  assert.ok(day.points.length <= 360 && day.points.length >= 359);
  const hit = day.points.find((p) => p[2] === 96)!;
  assert.equal(hit[1], 40);
  assert.equal(hit[7], 'ffmpeg');
  assert.equal(hit[0] % 240_000, 0);
  assert.ok(day.points.every((p, i) => i === 0 || p[0] > day.points[i - 1][0]));
});

test('a 3-hour gap stays a gap', () => {
  const c = clock(), h = createHistory({ now: c.now });
  for (let i = 0; i < 10; i++) feed(h, c, T0 + i * MIN);
  for (let i = 0; i < 10; i++) feed(h, c, T0 + 3 * HOUR + i * MIN);
  const p = h.get(6).points;
  assert.equal(p.length, 20);
  assert.ok(p[10][0] - p[9][0] > 2.5 * HOUR);
  assert.ok(h.get(24).points.every((x) => x[0] < T0 + 10 * MIN || x[0] >= T0 + 3 * HOUR - 4 * MIN));
});

test('a clock moved back drops what is now in the future and never goes out of order', () => {
  const c = clock(), h = createHistory({ now: c.now });
  for (let i = 0; i < 60; i++) feed(h, c, T0 + i * MIN);
  feed(h, c, T0 + 30 * MIN, { cpu: 33 });
  for (let i = 31; i < 40; i++) feed(h, c, T0 + i * MIN);
  const p = h.get(1).points;
  assert.ok(p.every((x, i) => i === 0 || x[0] > p[i - 1][0]), 'ordered');
  assert.ok(p.every((x) => x[0] <= T0 + 41 * MIN), 'nothing from the old future');
});

test('a clock moved back by less than a minute or two stays ordered', () => {
  const c = clock(), h = createHistory({ now: c.now });
  for (let i = 0; i < 5; i++) feed(h, c, T0 + i * MIN);
  feed(h, c, T0 + 3 * MIN); // still inside the slack: merged, not appended
  feed(h, c, T0 + 5 * MIN);
  const t = h.get(1).points.map((x) => x[0]);
  assert.deepEqual(t, [0, 1, 2, 3, 4, 5].map((i) => T0 + i * MIN));
});

test('a damaged, future-dated or hand-edited file yields only valid points, in order', () => {
  const good = point(T0 - 2 * MIN), older = point(T0 - 5 * MIN);
  const bad: unknown[] = [
    null, 'x', [], [T0], { t: T0 }, [T0 - MIN, 'a', 50, 5, 45, 40, 80, null], [T0 - MIN, 101, 50, 5, 45, 40, 80, null],
    [T0 - MIN, 10, '50', 5, 45, 40, 80, null], [T0 - MIN, 10, 50, 5, 45, null, 80, null], [T0 - MIN, 10, 50, 5, 45, 40, 80, 7],
    point(T0 + HOUR), point(T0 - 25 * HOUR),
  ];
  const c = clock();
  assert.deepEqual(createHistory({ now: c.now, load: () => ({ v: 1, points: [good, ...bad, older, good] }) }).get(24).points.length, 2);
  assert.deepEqual(createHistory({ now: c.now, load: () => ({ v: 1, points: [good, ...bad, older] }) }).get(1).points, [older, good]);
  for (const junk of [null, 5, 'x', [], { points: 'no' }, { v: 1 }]) assert.deepEqual(createHistory({ now: c.now, load: () => junk }).get(24).points, []);
  assert.deepEqual(createHistory({ now: c.now, load: () => { throw new Error('boom'); } }).get(24).points, []);
});

test('a restart inside the same minute carries that minute on', () => {
  const c = clock();
  const h = createHistory({ now: c.now, load: () => ({ v: 1, points: [point(T0, { cpu: 80, temp: 90 })] }) });
  feed(h, c, T0 + 30_000, { cpu: 20 });
  assert.deepEqual(h.get(1).points.map((p) => [p[0], p[1], p[2]]), [[T0, 50, 90]]);
});

test('the file: temp-then-rename, readable again, in a folder with Arabic and spaces', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'dashy-h-')), 'مجلد العمل');
  await mkdir(dir);
  const path = join(dir, 'history.json'), store = fileHistoryStore(path);
  assert.equal(store.load(), null);
  await store.save([point(T0)]);
  await store.save([point(T0), point(T0 + MIN)]);
  assert.deepEqual(await readdir(dir), ['history.json']);
  assert.deepEqual(store.load(), { v: 1, points: [point(T0), point(T0 + MIN)] });
  await writeFile(path, '{"v":1,"points":[[1,');
  assert.equal(store.load(), null);
  // the rename cannot land on a folder: the save fails and leaves no temporary file
  await rm(path);
  await mkdir(join(path, 'x'), { recursive: true });
  await assert.rejects(store.save([point(T0)]));
  assert.deepEqual(await readdir(dir), ['history.json']);
  assert.ok(await readFile(path).then(() => false, () => true));
});

test('a failed save is logged once, never throws, and history goes on in memory', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const c = clock(), h = createHistory({ now: c.now, save: async () => { throw new Error('read-only folder'); } });
  feed(h, c, T0);
  await h.flush(); await h.flush();
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(h.get(1).points.length, 1);
});

test('two flushes never write at the same time', async () => {
  let active = 0, most = 0;
  const h = createHistory({ now: () => T0, save: async () => { most = Math.max(most, ++active); await new Promise((r) => setTimeout(r, 10)); active--; } });
  await Promise.all([h.flush(), h.flush()]);
  assert.equal(most, 1);
});

test('history.get: 1, 6 or 24 hours only, and says so when there is no history', async () => {
  const d = createDispatcher(fakeControls(), { history: createHistory({ now: () => T0 }) });
  assert.deepEqual(await d('history.get', { hours: 1 }), { step: MIN, points: [] });
  assert.deepEqual(await d('history.get', { hours: 24 }), { step: 240_000, points: [] });
  for (const hours of [undefined, 2, '6' as unknown as number, 0]) await assert.rejects(d('history.get', { hours }), { message: 'Pick 1, 6 or 24 hours.' });
  await assert.rejects(createDispatcher(fakeControls())('history.get', { hours: 1 }), { message: 'History is not available on this laptop.' });
});

test('FAKE history: a day, a 3-hour sleep, a hot spell, named programs, the same every time', () => {
  const a = fakeHistory(T0);
  assert.deepEqual(a, fakeHistory(T0));
  const h = createHistory({ now: () => T0, load: () => ({ v: 1, points: a }) });
  assert.equal(h.get(6).points.length > 100, true);
  assert.ok(a.length >= 1250 && a.length <= 1260, `${a.length}`);
  const gaps = a.slice(1).map((p, i) => p[0] - a[i][0]).filter((g) => g > MIN);
  assert.equal(gaps.length, 1);
  assert.ok(gaps[0] >= 3 * HOUR && gaps[0] <= 3 * HOUR + MIN);
  assert.ok(a.filter((p) => p[2]! >= 90).length >= 5);
  assert.ok(new Set(a.map((p) => p[7]).filter(Boolean)).size >= 3);
  assert.ok(a.every((p) => p[7] === null || p[1] >= 50));
  assert.equal(createHistory({ now: () => T0, load: () => ({ v: 1, points: a }) }).get(24).points.length <= 360, true);
});

test('a 24-hour bucket whose busiest minute has no program takes the busiest one that has', () => {
  const c = clock(), h = createHistory({ now: c.now });
  feed(h, c, T0, { cpu: 60 }, 'chrome');
  feed(h, c, T0 + MIN, { cpu: 99 });
  feed(h, c, T0 + 2 * MIN, { cpu: 70 }, 'ffmpeg');
  assert.equal(h.get(24).points[0][7], 'ffmpeg');
});

// a saved day, and an agent that starts with its clock at `boot`
const YEAR2000 = Date.UTC(2000, 0, 1);
const savedDay = (n: number) => Array.from({ length: n }, (_, i) => point(T0 - (n - 1 - i) * MIN));
function booted(boot: number, saved: Point[]) {
  let wall = boot, mono = 0, file: Point[] | null = null;
  const h = createHistory({ now: () => wall, mono: () => mono, load: () => ({ v: 1, points: saved }), save: async (p) => { file = p; } });
  return {
    h,
    file: () => file,
    pass: (ms: number) => { wall += ms; mono += ms; },
    set: (t: number) => { wall = t; },
    record: (o: Partial<Reading> = {}) => h.add(reading(wall, o)),
  };
}
const ordered = (p: Point[]) => p.every((x, i) => i === 0 || x[0] > p[i - 1][0]);

test('a wrong clock at start does not erase the saved day, and what it recorded is moved to the right time', async () => {
  const b = booted(YEAR2000, savedDay(600));
  for (let i = 0; i < 10; i++) { b.record({ cpu: 30 }); b.pass(MIN); }
  await b.h.flush();
  assert.equal(b.file(), null, 'the file is not overwritten while the clock looks wrong');
  b.set(T0 + 30 * MIN);
  b.record({ cpu: 30 });
  await b.h.flush();
  const p = b.file()!;
  assert.equal(p.length, 611);
  assert.ok(ordered(p));
  assert.equal(p[0][0], T0 - 599 * MIN);
  assert.equal(p[599][0], T0);
  assert.equal(p[600][0], T0 + 20 * MIN);
  assert.equal(p[610][0], T0 + 30 * MIN);
  assert.equal(b.h.get(24).points.at(-1)![0] >= T0 + 28 * MIN, true);
});

test('a clock corrected just before a save is noticed by the save itself', async () => {
  const b = booted(YEAR2000, savedDay(600));
  for (let i = 0; i < 10; i++) { b.record(); b.pass(MIN); }
  b.set(T0 + 30 * MIN);
  await b.h.flush();
  assert.equal(b.file()!.length, 610);
  assert.ok(ordered(b.file()!));
});

test('saved points still in the future after 24 hours of running are given up, and saving starts again', async () => {
  const b = booted(T0, [point(T0 - MIN), point(T0 + 400 * 24 * HOUR)]);
  b.record();
  assert.equal(b.h.get(1).points.length, 2, 'the saved minutes that are not in the future are shown');
  b.pass(23 * HOUR);
  await b.h.flush();
  assert.equal(b.file(), null);
  b.pass(HOUR);
  b.record();
  await b.h.flush();
  assert.ok(b.file()!.length >= 1 && b.file()!.every((p) => p[0] <= T0 + 24 * HOUR));
  assert.ok(ordered(b.file()!));
});

test('a history file over 5 MB is not loaded, and one line says so', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const path = join(await mkdtemp(join(tmpdir(), 'dashy-h-')), 'history.json');
  await writeFile(path, '{"v":1,"points":[]}' + ' '.repeat(5 * 1024 * 1024));
  assert.equal(fileHistoryStore(path).load(), null);
  assert.equal(warn.mock.callCount(), 1);
});

test('the temporary file is on disk before it takes the name', async (t) => {
  const path = join(await mkdtemp(join(tmpdir(), 'dashy-h-')), 'history.json');
  await writeFile(path, 'old');
  const probe = await open(path, 'r');
  const proto = Object.getPrototypeOf(probe);
  await probe.close();
  const real = proto.sync, seen: string[] = [];
  t.mock.method(proto, 'sync', async function (this: unknown) {
    seen.push(await readFile(path, 'utf8'), await readFile(`${path}.tmp`, 'utf8'));
    return real.call(this);
  });
  await fileHistoryStore(path).save([point(T0)]);
  assert.deepEqual(seen, ['old', JSON.stringify({ v: 1, points: [point(T0)] })]);
});
