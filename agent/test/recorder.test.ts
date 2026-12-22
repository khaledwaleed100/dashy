import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder } from '../src/recorder.ts';
import type { Reading } from '../src/collect.ts';

const reading = (o: Partial<Reading> = {}): Reading =>
  ({ t: 1, cpu: 10, cpuTemp: null, gpu: null, gpuTemp: null, ram: 40, battery: { percent: 80, plugged: true }, ...o });
const settle = () => new Promise<void>((r) => setImmediate(r));

// a monotonic clock and its timers
function rig(o: { light?: (n: number) => Promise<Reading> | Reading; topProgram?: () => Promise<string | null>; phones?: () => number } = {}) {
  let t = 0, seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const lights: { at: number; gpu: boolean }[] = [], tops: number[] = [], got: [Reading, string | null][] = [];
  const rec = createRecorder({
    now: () => t,
    setTimer: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; },
    clearTimer: (h) => { timers.delete(h as number); },
    phones: o.phones ?? (() => 0),
    light: async ({ gpu }) => { lights.push({ at: t, gpu }); return (o.light ?? (() => reading()))(lights.length); },
    topProgram: async () => { tops.push(t); return (o.topProgram ?? (async () => 'chrome'))(); },
  });
  rec.onReading((r, top) => got.push([r, top]));
  const advance = async (ms: number) => {
    const end = t + ms;
    await settle();
    for (;;) {
      const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); t = Math.max(t, next[1].at); next[1].fn(); await settle();
    }
    t = end;
  };
  return { rec, lights, tops, got, advance, jump: (ms: number) => { t += ms; }, timers };
}

test('plugged in: a reading at once, then every 15 s, with the graphics card', async () => {
  const r = rig();
  r.rec.start(); r.rec.start();
  await r.advance(60_000);
  assert.deepEqual(r.lights.map((l) => l.at), [0, 15_000, 30_000, 45_000, 60_000]);
  assert.ok(r.lights.every((l) => l.gpu));
  assert.equal(r.got.length, 5);
});

test('on battery with no phone: every 30 s and the graphics card is left alone', async () => {
  const r = rig({ light: () => reading({ battery: { percent: 50, plugged: false } }) });
  r.rec.start();
  await r.advance(90_000);
  assert.deepEqual(r.lights.map((l) => l.at), [0, 30_000, 60_000, 90_000]);
  assert.deepEqual(r.lights.slice(1).map((l) => l.gpu), [false, false, false]);
});

test('on battery with a phone open: the graphics card is read, every 15 s', async () => {
  const r = rig({ light: () => reading({ battery: { percent: 50, plugged: false } }), phones: () => 1 });
  r.rec.start();
  await r.advance(30_000);
  assert.deepEqual(r.lights.map((l) => l.at), [0, 15_000, 30_000]);
  assert.ok(r.lights.every((l) => l.gpu));
});

test('a desktop without a battery counts as plugged in', async () => {
  const r = rig({ light: () => reading({ battery: null }) });
  r.rec.start();
  await r.advance(30_000);
  assert.equal(r.lights.length, 3);
});

test('the busiest program: only at 50% or more, and once a minute at most', async () => {
  let cpu = 49;
  const r = rig({ light: () => reading({ cpu }) });
  r.rec.start();
  await r.advance(60_000);
  assert.equal(r.tops.length, 0);
  assert.ok(r.got.every(([, top]) => top === null));
  cpu = 50;
  await r.advance(180_000);
  assert.deepEqual(r.tops, [75_000, 135_000, 195_000]);
  assert.equal(r.got.filter(([, top]) => top === 'chrome').length, 3);
});

test('slow readings never overlap', async () => {
  let active = 0, most = 0, finish = () => {};
  const r = rig({ light: () => { most = Math.max(most, ++active); return new Promise((res) => { finish = () => { active--; res(reading()); }; }); } });
  r.rec.start();
  await r.advance(19_000);
  assert.equal(r.lights.length, 1);
  finish();
  await r.advance(15_000);
  assert.equal(r.lights.length, 2);
  assert.equal(most, 1);
});

test('a reading that hangs is abandoned after 20 s and later ones go on', async () => {
  let late!: (v: Reading) => void;
  const r = rig({ light: (n) => (n === 1 ? new Promise<Reading>((res) => { late = res; }) : reading()) });
  r.rec.start();
  await r.advance(36_000);
  assert.equal(r.lights.length, 2);
  assert.equal(r.got.length, 1);
  late(reading({ cpu: 99 }));
  await r.advance(0);
  assert.equal(r.got.length, 1, 'the late answer is ignored');
});

test('a hanging or failing program lookup still delivers the reading', async () => {
  let n = 0;
  const r = rig({ light: () => reading({ cpu: 80 }), topProgram: () => (++n === 1 ? new Promise(() => {}) : Promise.reject(new Error('x'))) });
  r.rec.start();
  await r.advance(90_000);
  assert.ok(r.got.length >= 4);
  assert.ok(r.got.every(([, top]) => top === null));
});

test('a failing reading is skipped; a failing subscriber stops nobody', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const r = rig({ light: (n) => { if (n === 2) throw new Error('x'); return reading(); } });
  const after: number[] = [];
  r.rec.onReading(() => { throw new Error('sync'); });
  r.rec.onReading(async () => { throw new Error('async'); });
  r.rec.onReading(() => after.push(1));
  r.rec.start();
  await r.advance(45_000);
  assert.equal(r.lights.length, 4);
  assert.equal(after.length, 3);
});

test('after a long pause it goes on without a burst; stop ends it', async () => {
  const r = rig();
  r.rec.start();
  await r.advance(15_000);
  r.jump(3 * 3_600_000);
  await r.advance(0);
  assert.equal(r.lights.length, 3, 'the one overdue reading');
  await r.advance(14_000);
  assert.equal(r.lights.length, 3);
  r.rec.stop();
  await r.advance(60_000);
  assert.equal(r.lights.length, 3);
});

test('the default timers do not keep the agent alive', async () => {
  const before = process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
  const rec = createRecorder({ light: async () => reading(), topProgram: async () => null, phones: () => 0 });
  rec.start();
  await settle();
  assert.equal(process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length, before);
  rec.stop();
});

test('uneven reading times do not push the program lookup past a minute', async () => {
  const r: ReturnType<typeof rig> = rig({ light: (n) => { r.jump(n === 1 ? 900 : 100); return reading({ cpu: 80 }); } });
  r.rec.start();
  await r.advance(190_000);
  assert.equal(r.tops.length, 4);
  assert.ok(r.tops.slice(1).every((t, i) => t - r.tops[i] < 61_000), `${r.tops}`);
});

test('an abandoned reading is logged once, and again only after one that answered', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  let hang = true;
  const r = rig({ light: () => (hang ? new Promise<Reading>(() => {}) : reading()) });
  r.rec.start();
  await r.advance(120_000);
  assert.equal(warn.mock.callCount(), 1);
  hang = false;
  await r.advance(60_000);
  assert.equal(warn.mock.callCount(), 1);
  hang = true;
  await r.advance(120_000);
  assert.equal(warn.mock.callCount(), 2);
});
