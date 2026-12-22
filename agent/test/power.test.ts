import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPower, fakePowerSource, type PowerSource } from '../src/power.ts';
import type { PowerMode } from '../src/protocol.ts';

const BAD_MIN = 'Pick 1 hour, 2 hours or until you turn it off.';

function rig(over: Partial<PowerSource> = {}) {
  const calls: string[] = [];
  let holding = false, screen = false, mode: PowerMode | null = 'balanced';
  const source: PowerSource = {
    state: async () => ({ holding, screen, mode }),
    hold: async (on, s) => { calls.push(`hold(${on},${s})`); holding = on; screen = on && s; },
    setMode: async (m) => { calls.push(`mode(${m})`); return m; },
    ...over,
  };
  let t = 1_000_000;
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const hub = createPower({
    source, now: () => t,
    setTimer: (fn, ms) => { const x = { fn: () => { x.cleared = true; fn(); }, ms, cleared: false }; timers.push(x); return x; },
    clearTimer: (h) => { (h as { cleared: boolean }).cleared = true; },
  });
  return { hub, calls, timers, forget: () => { holding = false; screen = false; }, live: () => timers.filter((x) => !x.cleared) };
}

test('on with 60 minutes holds, sets the deadline and arms one timer; the timer releases', async () => {
  const r = rig();
  const info = await r.hub.keepAwake({ on: true, minutes: 60 });
  assert.deepEqual(r.calls, ['hold(true,false)']);
  assert.deepEqual(info, { keepAwake: true, screen: false, until: 1_000_000 + 3_600_000, mode: 'balanced' });
  assert.equal(r.live().length, 1);
  assert.equal(r.live()[0].ms, 3_600_000);
  r.live()[0].fn();
  await new Promise((x) => setImmediate(x));
  assert.equal(r.calls.at(-1), 'hold(false,false)');
  assert.deepEqual(await r.hub.get(), { keepAwake: false, screen: false, until: null, mode: 'balanced' });
});

test('minutes 0 or absent means until turned off: no timer', async () => {
  for (const a of [{ on: true, minutes: 0 }, { on: true }]) {
    const r = rig();
    const info = await r.hub.keepAwake(a);
    assert.equal(info.keepAwake, true);
    assert.equal(info.until, null);
    assert.equal(r.live().length, 0);
  }
});

test('while on: screen only keeps the deadline and timer; minutes restarts or clears it', async () => {
  const r = rig();
  await r.hub.keepAwake({ on: true, minutes: 60 });
  const first = r.live()[0];
  const info = await r.hub.keepAwake({ on: true, screen: true });
  assert.equal(r.calls.at(-1), 'hold(true,true)');
  assert.equal(info.until, 1_000_000 + 3_600_000);
  assert.deepEqual(r.live(), [first]);
  assert.equal(info.screen, true);
  const again = await r.hub.keepAwake({ on: true, minutes: 120 });
  assert.equal(again.until, 1_000_000 + 7_200_000);
  assert.equal(first.cleared, true);
  assert.equal(r.live().length, 1);
  assert.equal(r.calls.at(-1), 'hold(true,true)', 'screen choice is kept');
  const open = await r.hub.keepAwake({ on: true, minutes: 0 });
  assert.equal(open.until, null);
  assert.equal(r.live().length, 0);
});

test('off releases, clears the timer and the deadline; screen without on is ignored', async () => {
  const r = rig();
  await r.hub.keepAwake({ on: true, minutes: 60 });
  const info = await r.hub.keepAwake({ on: false });
  assert.equal(r.calls.at(-1), 'hold(false,false)');
  assert.equal(r.live().length, 0);
  assert.deepEqual(info, { keepAwake: false, screen: false, until: null, mode: 'balanced' });
  const r2 = rig();
  const i2 = await r2.hub.keepAwake({ on: false, screen: true });
  assert.equal(i2.keepAwake, false);
  assert.ok(!r2.calls.some((c) => c === 'hold(true,true)'));
});

test('bad minutes and bad on are rejected and change nothing', async () => {
  const r = rig();
  for (const minutes of [5, -1, 61, '60' as any, NaN]) {
    await assert.rejects(r.hub.keepAwake({ on: true, minutes }), (e: Error) => e.message === BAD_MIN);
  }
  await assert.rejects(r.hub.keepAwake({ on: 'yes' as any }), (e: Error) => e.message === 'Turn Keep awake on or off.');
  assert.deepEqual(r.calls, []);
  assert.equal(r.timers.length, 0);
});

test('helper restart: state says not holding while the hub thinks on -> off, timer cleared', async () => {
  const r = rig();
  await r.hub.keepAwake({ on: true, minutes: 60 });
  r.forget();
  const info = await r.hub.get();
  assert.deepEqual(info, { keepAwake: false, screen: false, until: null, mode: 'balanced' });
  assert.equal(r.live().length, 0);
});

test('a release that fails at the deadline still leaves the hub off with no timer', async () => {
  let n = 0, held = false;
  const hold = async (on: boolean) => { if (!on) { n++; throw new Error('boom'); } held = true; };
  const r2 = rig({ hold, state: async () => ({ holding: held, screen: false, mode: null }) });
  await r2.hub.keepAwake({ on: true, minutes: 60 });
  r2.live()[0].fn();
  await new Promise((x) => setImmediate(x));
  assert.equal(n, 1);
  assert.equal(r2.live().length, 0);
  // the helper still says holding (release failed); the hub must not claim a deadline
  const info = await r2.hub.get();
  assert.equal(info.until, null);
});

test('a failed hold(true) leaves the hub off and rethrows the message', async () => {
  const r = rig({ hold: async () => { throw new Error('nope'); } });
  await assert.rejects(r.hub.keepAwake({ on: true, minutes: 60 }), /nope/);
  assert.equal(r.live().length, 0);
  assert.equal((await r.hub.get()).until, null);
});

test('close clears any timer', async () => {
  const r = rig();
  await r.hub.keepAwake({ on: true, minutes: 60 });
  r.hub.close();
  assert.equal(r.live().length, 0);
});

test('setMode returns the read-back mode, or rejects when unsupported', async () => {
  const r = rig({ setMode: async () => 'balanced' });
  assert.equal((await r.hub.setMode('performance')).mode, 'balanced');
  const r2 = rig({ setMode: async () => null });
  await assert.rejects(r2.hub.setMode('efficiency'), (e: Error) => e.message === "This laptop doesn't allow changing the power mode from here.");
});

test('fakePowerSource holds and switches', async () => {
  const s = fakePowerSource();
  await s.hold(true, true);
  assert.deepEqual(await s.state(), { holding: true, screen: true, mode: 'balanced' });
  assert.equal(await s.setMode('efficiency'), 'efficiency');
  assert.equal((await s.state()).mode, 'efficiency');
});

test('off always releases, even when the hub already thinks it is off (failed deadline release)', async () => {
  let held = false, failRelease = true;
  const r = rig({
    hold: async (on) => { if (!on && failRelease) throw new Error('boom'); held = on; },
    state: async () => ({ holding: held, screen: false, mode: null }),
  });
  await r.hub.keepAwake({ on: true, minutes: 60 });
  r.live()[0].fn();
  await new Promise((x) => setImmediate(x));
  assert.equal(held, true);
  assert.equal((await r.hub.get()).keepAwake, true);
  failRelease = false;
  const info = await r.hub.keepAwake({ on: false });
  assert.equal(held, false);
  assert.equal(info.keepAwake, false);
  assert.equal((await r.hub.get()).keepAwake, false);
});

test('a failed hold(true) while already on keeps the previous deadline and timer', async () => {
  let fail = false, held = false;
  const r = rig({
    hold: async (on) => { if (fail) throw new Error('nope'); held = on; },
    state: async () => ({ holding: held, screen: false, mode: null }),
  });
  await r.hub.keepAwake({ on: true, minutes: 60 });
  const t = r.live()[0];
  fail = true;
  await assert.rejects(r.hub.keepAwake({ on: true, minutes: 120 }), /nope/);
  assert.equal(t.cleared, false);
  assert.equal(r.live().length, 1);
  assert.equal((await r.hub.get()).until, 1_000_000 + 3_600_000);
});

test('calls are serialised and a failed call does not block the next', async () => {
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  let first = true;
  const r = rig({
    hold: async (on) => { order.push(`start${on}`); if (first) { first = false; await gate; throw new Error('x'); } order.push(`end${on}`); },
  });
  const p1 = r.hub.keepAwake({ on: true, minutes: 60 }).catch(() => 'failed');
  const p2 = r.hub.keepAwake({ on: false });
  await new Promise((x) => setImmediate(x));
  assert.deepEqual(order, ['starttrue'], 'second call waits');
  release();
  assert.equal(await p1, 'failed');
  await p2;
  assert.deepEqual(order, ['starttrue', 'startfalse', 'endfalse', 'startfalse', 'endfalse'], 'the failed on also queues one release, which lands after the queued off');
});

test('get re-reads when the deadline timer fires mid-read', async () => {
  let held = true, n = 0;
  const r = rig({
    hold: async (on) => { held = on; },
    state: async () => {
      n++;
      const snap = held;
      if (n === 2) { r.live()[0].fn(); await new Promise((x) => setImmediate(x)); } // stale snapshot taken before the release
      return { holding: snap, screen: false, mode: null };
    },
  });
  await r.hub.keepAwake({ on: true, minutes: 60 }); // state() call 1
  const info = await r.hub.get(); // call 2 fires the timer, call 3 re-reads
  assert.equal(info.keepAwake, false);
  assert.equal(info.until, null);
});

test('a failed hold(true) while off also queues a release, so a late "on" cannot hold with no deadline', async () => {
  const calls: string[] = [];
  const r = rig({ hold: async (on, s) => { calls.push(`hold(${on},${s})`); if (on) throw new Error('timed out'); } });
  await assert.rejects(r.hub.keepAwake({ on: true, minutes: 60 }), /timed out/);
  assert.deepEqual(calls, ['hold(true,false)', 'hold(false,false)']);
  // while already on, a failed change does not release
  const calls2: string[] = [];
  let fail = false;
  const r2 = rig({ hold: async (on, s) => { calls2.push(`hold(${on},${s})`); if (fail) throw new Error('x'); }, state: async () => ({ holding: true, screen: false, mode: null }) });
  await r2.hub.keepAwake({ on: true, minutes: 60 });
  fail = true;
  await assert.rejects(r2.hub.keepAwake({ on: true, minutes: 120 }));
  assert.deepEqual(calls2, ['hold(true,false)', 'hold(true,false)']);
});

test('a screen-only toggle with no minutes while the hub is off is a no-op (stale card after the deadline)', async () => {
  const r = rig();
  const info = await r.hub.keepAwake({ on: true, screen: true });
  assert.deepEqual(r.calls, []);
  assert.equal(info.keepAwake, false);
  assert.equal(r.timers.length, 0);
  // with minutes it still starts
  const started = await r.hub.keepAwake({ on: true, screen: true, minutes: 60 });
  assert.equal(started.keepAwake, true);
  assert.equal(started.screen, true);
});
