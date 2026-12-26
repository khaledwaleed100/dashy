import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts, readAlertSettings } from '../src/alerts.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { parseClientMsg, type Alert, type AlertSettings } from '../src/protocol.ts';
import type { Reading } from '../src/collect.ts';

const S = 1000, MIN = 60_000, HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 22);
const DEFAULTS: AlertSettings = { hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: true, limit: 100 }, power: { on: true }, hidden: { on: true } };

type R = { cpuT?: number | null; gpuT?: number | null; bat?: number | null; plugged?: boolean | null; top?: string | null };

type Rig = { settings?: unknown; save?: (s: AlertSettings) => void; top?: () => Promise<string | null>; state?: unknown; at?: number; saveState?: (s: unknown) => void };
function rig(o: Rig = {}) {
  let t = o.at ?? START, mono = 0;
  let state: unknown = o.state;
  const sent: Alert[] = [], saved: AlertSettings[] = [], timers = new Map<number, { fn: () => void; at: number }>();
  let handle = 0, asked = 0;
  const alerts = createAlerts({
    settings: o.settings, name: 'BIGPC', startId: t, now: () => t, mono: () => mono,
    state: o.state, saveState: o.saveState ?? ((s) => { state = JSON.parse(JSON.stringify(s)); }),
    saveSettings: o.save ?? ((s) => { saved.push(s); }),
    topProgram: () => { asked++; return o.top ? o.top() : Promise.resolve(null); },
    setTimer: (fn, ms) => { timers.set(++handle, { fn, at: t + ms }); return handle; },
    clearTimer: (h) => { timers.delete(h as number); },
  });
  alerts.onAlert((a) => sent.push(a));
  const settle = () => new Promise<void>((r) => setImmediate(r));
  const pass = async (ms: number) => {
    await settle();
    t += ms;
    mono += ms;
    for (const [k, v] of [...timers]) if (v.at <= t) { timers.delete(k); v.fn(); }
    await settle();
  };
  // one reading at the current time
  const read = async (r: R = {}) => {
    const bat = r.bat === undefined ? 50 : r.bat;
    alerts.reading({
      t, cpu: 10, cpuTemp: r.cpuT === undefined ? 50 : r.cpuT, gpu: 0, gpuTemp: r.gpuT === undefined ? 50 : r.gpuT, ram: 30,
      battery: bat === null ? null : { percent: bat, plugged: r.plugged === undefined ? true : r.plugged },
    } satisfies Reading, r.top ?? null);
    await settle();
  };
  // n readings, `every` ms apart, the first one after `every`
  const run = async (n: number, r: R = {}, every = 15 * S) => { for (let i = 0; i < n; i++) { await pass(every); await read(r); } };
  return {
    alerts, sent, saved, read, run, pass,
    set now(v: number) { t = v; }, get now() { return t; }, get asked() { return asked; }, get state() { return state; },
    // the agent restarted `ms` later, on the state this one saved
    restart: (ms = MIN, more: Rig = {}) => rig({ ...o, state, at: t + ms, ...more }),
    texts: () => sent.map((a) => a.text || a.title), kinds: () => sent.map((a) => a.kind),
  };
}

test('hot: fires after 30 s at or over the limit, with the exact wording', async () => {
  const h = rig();
  await h.read({ cpuT: 90, top: 'Blender' });
  await h.run(1, { cpuT: 94 });
  assert.equal(h.sent.length, 0);
  await h.run(1, { cpuT: 93.6 });
  assert.deepEqual(h.sent, [{ id: START + 1, at: START + 30 * S, kind: 'hot', title: 'Laptop is hot', text: 'Processor at 94 °C. Busiest: Blender.' }]);
});

test('hot: the graphics card alone, without a program name', async () => {
  const h = rig();
  await h.run(3, { gpuT: 91 });
  assert.deepEqual(h.texts(), ['Graphics card at 91 °C.']);
  assert.equal(h.asked, 1);
});

test('hot: names the hotter of the two; each keeps its own streak', async () => {
  const h = rig();
  await h.run(3, { cpuT: 92, gpuT: 95 });
  assert.deepEqual(h.texts(), ['Graphics card at 95 °C.']);
  const g = rig();
  await g.run(1, { cpuT: 95, gpuT: 50 });
  await g.run(1, { cpuT: 50, gpuT: 95 });
  await g.run(1, { cpuT: 95, gpuT: 50 });
  await g.run(1, { cpuT: 50, gpuT: 95 });
  assert.equal(g.sent.length, 0);
});

test('hot: one hot reading, or a cool one inside the 30 s, does not fire', async () => {
  const h = rig();
  await h.run(1, { cpuT: 99 });
  await h.run(10);
  await h.run(2, { cpuT: 99 });
  await h.run(1, { cpuT: 89 });
  await h.run(2, { cpuT: 99 });
  assert.equal(h.sent.length, 0);
});

test('hot: two readings 30 s apart are enough; long gaps and null reset the streak', async () => {
  const slow = rig();
  await slow.run(2, { cpuT: 95, plugged: false, gpuT: null }, 30 * S);
  assert.deepEqual(slow.kinds(), ['hot']);
  const gap = rig();
  await gap.run(1, { cpuT: 95 });
  await gap.run(3, { cpuT: 95 }, 3 * HOUR);
  await gap.run(3, { cpuT: 95 }, 46 * S);
  assert.equal(gap.sent.length, 0);
  const slowGap = rig();
  await slowGap.run(3, { cpuT: 95, plugged: false }, 91 * S);
  assert.equal(slowGap.sent.length, 0);
  await slowGap.run(1, { cpuT: 95, plugged: false }, 90 * S);
  assert.equal(slowGap.sent.length, 1);
  const nul = rig();
  await nul.run(2, { cpuT: 95 });
  await nul.run(1, { cpuT: null });
  await nul.run(2, { cpuT: 95 });
  assert.equal(nul.sent.length, 0);
  await nul.run(1, { cpuT: 95 });
  assert.equal(nul.sent.length, 1);
  const back = rig();
  await back.run(2, { cpuT: 95 });
  back.now = back.now - HOUR; // the clock jumps back
  await back.run(2, { cpuT: 95 });
  assert.equal(back.sent.length, 0);
});

test('hot: an 89/91 wobble for an hour gives one alert; so does staying hot', async () => {
  const h = rig();
  await h.run(3, { cpuT: 91 });
  for (let i = 0; i < 60; i++) { await h.run(1, { cpuT: 89 }); await h.run(3, { cpuT: 91 }); }
  await h.run(240, { cpuT: 95 });
  assert.deepEqual(h.kinds(), ['hot']);
});

test('hot: ready again 5 degrees below, but not twice in 10 minutes', async () => {
  const h = rig();
  await h.run(3, { cpuT: 91 });
  await h.run(1, { cpuT: 86 });
  await h.run(40, { cpuT: 91 });
  assert.equal(h.sent.length, 1);
  await h.run(1, { cpuT: 85 });
  await h.run(3, { cpuT: 91 });
  assert.equal(h.sent.length, 2);
  await h.run(1, { cpuT: 85 });
  await h.run(10, { cpuT: 91, bat: 10, plugged: false }); // hot is held back, battery low is not
  assert.deepEqual(h.kinds(), ['hot', 'hot', 'low']);
  await h.run(40, { cpuT: 91, bat: 10, plugged: false });
  assert.deepEqual(h.kinds(), ['hot', 'hot', 'low', 'hot']);
});

test('hot: asks for the busiest program when the last name is over 2 minutes old', async () => {
  const h = rig({ top: () => Promise.resolve('Game') });
  await h.read({ top: 'Old' });
  await h.run(9);
  await h.run(3, { cpuT: 95 });
  assert.equal(h.asked, 1);
  assert.deepEqual(h.texts(), ['Processor at 95 °C. Busiest: Game.']);
});

test('hot: a slow busiest program is waited for 6 s at most and holds nothing else up', async () => {
  const h = rig({ top: () => new Promise(() => {}) });
  await h.run(3, { cpuT: 95 });
  assert.equal(h.sent.length, 0);
  h.alerts.event('sleep');
  assert.deepEqual(h.kinds(), ['sleep']);
  await h.pass(5 * S);
  await h.run(1, { cpuT: 95 }, 0);
  assert.equal(h.sent.length, 1);
  await h.pass(1 * S);
  assert.deepEqual(h.texts(), ['Laptop is going to sleep.', 'Processor at 95 °C.']);
  assert.ok(h.sent[1].id > h.sent[0].id);
  assert.equal(h.asked, 1);
  const bad = rig({ top: () => Promise.reject(new Error('no list')) });
  await bad.run(3, { cpuT: 95 });
  assert.deepEqual(bad.texts(), ['Processor at 95 °C.']);
});

test('low: fires at the limit unplugged, also on the first reading; ready when plugged in or 5% above', async () => {
  const h = rig();
  await h.read({ bat: 18, plugged: false });
  assert.deepEqual(h.sent.map((a) => [a.title, a.text]), [['Laptop battery low', '18% left.']]);
  await h.run(80, { bat: 17, plugged: false });
  await h.run(4, { bat: 24, plugged: false });
  await h.run(4, { bat: 19, plugged: false });
  assert.equal(h.sent.length, 1);
  await h.run(1, { bat: 25, plugged: false });
  await h.run(1, { bat: 20, plugged: false });
  assert.equal(h.sent.length, 2);
  await h.run(50, { bat: 15, plugged: true });
  assert.equal(h.sent.length, 2);
  await h.run(1, { bat: 15, plugged: false });
  assert.equal(h.sent.length, 3);
});

test('low: not while plugged in or above the limit', async () => {
  const h = rig();
  await h.run(4, { bat: 3, plugged: true });
  await h.run(4, { bat: 21, plugged: false });
  assert.equal(h.sent.length, 0);
});

test('charged: silent when already full at the start; ready when unplugged or 5% below', async () => {
  const h = rig();
  await h.run(20, { bat: 100 });
  assert.equal(h.sent.length, 0);
  await h.run(1, { bat: 96 });
  await h.run(1, { bat: 100 });
  assert.equal(h.sent.length, 0);
  await h.run(1, { bat: 95 });
  await h.run(1, { bat: 100 });
  assert.deepEqual(h.sent.map((a) => [a.title, a.text]), [['Laptop charged', '100%.']]);
  await h.run(1, { bat: 100, plugged: false });
  await h.run(1, { bat: 100 });
  assert.equal(h.sent.length, 1); // 10-minute rule
  await h.run(45, { bat: 100 });
  assert.equal(h.sent.length, 2);
});

test('battery: unknown plugged state and no battery fire nothing and re-arm nothing', async () => {
  const h = rig();
  await h.run(4, { bat: 5, plugged: null });
  await h.run(4, { bat: 100, plugged: null });
  await h.run(4, { bat: null });
  assert.equal(h.sent.length, 0);
  await h.run(1, { bat: 100 }); // the first reading that can be told: already full
  assert.equal(h.sent.length, 0);
  await h.run(1, { bat: 10, plugged: false });
  await h.run(50, { bat: 50, plugged: null });
  await h.run(1, { bat: null });
  await h.run(1, { bat: 10, plugged: false });
  assert.deepEqual(h.kinds(), ['low']);
});

test('limits: a changed limit is judged from fresh', async () => {
  const h = rig();
  await h.read({ bat: 85 });
  h.alerts.set({ charged: { limit: 80 } });
  await h.run(4, { bat: 85 });
  assert.equal(h.sent.length, 0);
  h.alerts.set({ low: { limit: 50 } });
  await h.run(1, { bat: 45, plugged: false });
  assert.deepEqual(h.kinds(), ['low']);
  h.alerts.set({ low: { limit: 48 } }); // straight after: the 10-minute rule starts afresh too
  await h.run(1, { bat: 45, plugged: false });
  assert.deepEqual(h.kinds(), ['low', 'low']);
  h.alerts.set({ low: { limit: 48 } }); // unchanged: nothing is re-armed
  await h.run(50, { bat: 45, plugged: false });
  assert.equal(h.sent.length, 2);
});

test('off: nothing fires; off and on re-arms', async () => {
  const h = rig({ settings: { hot: { on: false, limit: 90 }, power: { on: false } } });
  await h.run(4, { cpuT: 99 });
  h.alerts.event('sleep');
  h.alerts.event('shutdown');
  assert.equal(h.sent.length, 0);
  h.alerts.set({ hot: { on: true } });
  await h.run(3, { cpuT: 99 });
  assert.deepEqual(h.kinds(), ['hot']);
  h.alerts.set({ hot: { on: false } });
  h.alerts.set({ hot: { on: true } });
  await h.run(3, { cpuT: 99 });
  assert.deepEqual(h.kinds(), ['hot', 'hot']);
});

test('sleep and shutdown: wording, and at most one of each in 10 minutes, resume or not', async () => {
  const h = rig();
  h.alerts.event('sleep');
  h.alerts.event('shutdown');
  assert.deepEqual(h.sent.map((a) => [a.kind, a.title, a.text]), [['sleep', 'Laptop is going to sleep.', ''], ['shutdown', 'Laptop is shutting down.', '']]);
  for (let i = 0; i < 7; i++) { // standby flapping
    await h.pass(80 * S);
    h.alerts.event('resume');
    h.alerts.event('sleep');
    h.alerts.event('shutdown');
  }
  assert.equal(h.sent.length, 2);
  await h.pass(40 * S); // 10 minutes
  h.alerts.event('sleep');
  h.alerts.event('shutdown');
  assert.equal(h.sent.length, 4);
});

test('resume clears the hot streak', async () => {
  const h = rig();
  await h.run(2, { cpuT: 95 });
  h.alerts.event('resume');
  await h.run(2, { cpuT: 95 });
  assert.equal(h.sent.length, 0);
  await h.run(1, { cpuT: 95 });
  assert.equal(h.sent.length, 1);
});

test('a sleep over 10 minutes ends the heat episode: waking still hot alerts again after 30 s', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95 });
  h.alerts.event('sleep');
  await h.pass(11 * MIN);
  h.alerts.event('resume');
  await h.run(2, { cpuT: 95 });
  assert.deepEqual(h.kinds(), ['hot', 'sleep']);
  await h.run(1, { cpuT: 95 });
  assert.deepEqual(h.kinds(), ['hot', 'sleep', 'hot']);
});

test('a short sleep keeps the heat episode', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95 });
  await h.pass(9 * MIN);
  h.alerts.event('resume');
  await h.run(60, { cpuT: 95 }, 30 * S);
  assert.deepEqual(h.kinds(), ['hot']);
});

test('the sleep is measured by the wall clock, whether or not resume is heard, or heard before the next reading', async () => {
  for (const resume of ['none', 'before', 'after']) {
    const h = rig();
    await h.run(3, { cpuT: 95 });
    h.now = h.now + HOUR; // asleep: the monotonic clock need not have moved
    if (resume === 'before') h.alerts.event('resume');
    await h.read({ cpuT: 95 });
    if (resume === 'after') h.alerts.event('resume'); // which starts the 30 s again
    await h.run(3, { cpuT: 95 });
    assert.deepEqual(h.kinds(), ['hot', 'hot'], resume);
  }
});

test('resume takes the "going to sleep" alerts off the missed list, and only those', async () => {
  const h = rig();
  h.alerts.test();
  h.alerts.event('sleep');
  h.alerts.event('shutdown');
  await h.pass(MIN);
  h.alerts.event('resume');
  assert.deepEqual(h.alerts.missed(0).map((a) => a.kind), ['test', 'shutdown']);
  assert.deepEqual(h.restart(S).alerts.missed(0).map((a) => a.kind), ['test'], 'also in the saved state');
});

test('a long sleep without a resume notice drops the stale "going to sleep" at the next reading', async () => {
  const h = rig();
  await h.run(1);
  h.alerts.event('sleep');
  h.now = h.now + HOUR;
  await h.read();
  assert.deepEqual(h.alerts.missed(0), []);
});

test('a sleep or shutdown started from Rabtix is not announced for 60 s', async () => {
  const h = rig();
  h.alerts.ownPowerAction();
  await h.pass(59 * S);
  h.alerts.event('sleep');
  h.alerts.event('shutdown');
  assert.equal(h.sent.length, 0);
  await h.pass(1 * S);
  h.alerts.event('sleep');
  assert.equal(h.sent.length, 1);
});

test('test alert: always sent, once per 5 s at most', async () => {
  const h = rig({ settings: { hot: { on: false }, low: { on: false }, charged: { on: false }, power: { on: false } } });
  h.alerts.test();
  await h.pass(4999);
  h.alerts.test();
  await h.pass(1);
  h.alerts.test();
  assert.deepEqual(h.sent.map((a) => [a.kind, a.title, a.text]), Array(2).fill(['test', 'Test alert', 'Alerts from BIGPC reach this phone.']));
});

test('missed: "shutting down" is stale once the agent has started again, "battery low" once it was plugged in', async () => {
  const h = rig();
  await h.run(1, { bat: 15, plugged: false });
  h.alerts.event('shutdown');
  h.alerts.test();
  assert.deepEqual(h.alerts.missed(0).map((a) => a.kind), ['low', 'shutdown', 'test']);
  const next = h.restart(2 * MIN);
  assert.deepEqual(next.alerts.missed(0).map((a) => a.kind), ['low', 'test']);
  await next.run(1, { bat: 15, plugged: null }); // can't tell
  await next.run(1, { bat: 15, plugged: false });
  assert.deepEqual(next.alerts.missed(0).map((a) => a.kind), ['low', 'test']);
  await next.run(1, { bat: 15, plugged: true });
  await next.run(1, { bat: 15, plugged: false });
  assert.deepEqual(next.alerts.missed(0).map((a) => a.kind), ['test']);
  assert.deepEqual(next.restart(S).alerts.missed(0).map((a) => a.kind), ['test'], 'also in the saved state');
});

test('a phone back after 29 minutes still gets it; a repeat still waits only 10', async () => {
  const h = rig();
  h.alerts.event('sleep');
  await h.pass(29 * MIN);
  assert.equal(h.alerts.missed(0).length, 1);
  h.alerts.event('sleep');
  assert.equal(h.sent.length, 2);
});

test('missed: a reading over 2 minutes later proves the laptop is awake: "sleep" and "shutting down" are stale', async () => {
  for (const kind of ['sleep', 'shutdown'] as const) {
    const h = rig();
    await h.read();
    h.alerts.event(kind); // then cancelled, or woken with no resume notice
    await h.run(8); // 2 minutes of readings: it may still be true
    assert.deepEqual(h.alerts.missed(0).map((a) => a.kind), [kind]);
    await h.run(1);
    assert.deepEqual(h.alerts.missed(0), []);
    assert.deepEqual(h.restart(S).alerts.missed(0), [], 'also in the saved state');
  }
  const h = rig();
  await h.read();
  h.alerts.event('sleep');
  await h.pass(5 * MIN);
  assert.equal(h.alerts.missed(0).length, 1, 'no reading yet: it may still be asleep');
  await h.read();
  assert.deepEqual(h.alerts.missed(0), []);
});

test('missed: higher numbers from the last 30 minutes, at most 20; numbers rise across restarts', async () => {
  const h = rig();
  h.alerts.test();
  await h.pass(5 * MIN);
  h.alerts.test();
  const [a, b] = h.sent;
  assert.deepEqual(h.alerts.missed(0), [a, b]);
  assert.deepEqual(h.alerts.missed(a.id), [b]);
  assert.deepEqual(h.alerts.missed(b.id), []);
  await h.pass(25 * MIN);
  assert.deepEqual(h.alerts.missed(0), [b]);
  await h.pass(5 * MIN);
  assert.deepEqual(h.alerts.missed(0), []);
  for (let i = 0; i < 25; i++) { await h.pass(5 * S); h.alerts.test(); }
  assert.deepEqual(h.alerts.missed(0), h.sent.slice(-20));
  const next = createAlerts({ now: () => START + HOUR, startId: START + HOUR, name: 'x', saveSettings: () => {} });
  const after: Alert[] = [];
  next.onAlert((x) => after.push(x));
  next.test();
  assert.ok(after[0].id > h.sent.at(-1)!.id);
});

test('a listener that throws does not stop the others', async () => {
  const h = rig();
  const got: string[] = [];
  h.alerts.onAlert(() => { throw new Error('gone'); });
  h.alerts.onAlert((a) => got.push(a.kind));
  h.alerts.test();
  assert.deepEqual(got, ['test']);
});

test('get: settings and which temperatures were readable in the last 2 minutes', async () => {
  const h = rig();
  assert.deepEqual(h.alerts.get(), { settings: DEFAULTS, temps: false, cpuTemp: false, gpuTemp: false });
  await h.read({ cpuT: 50, gpuT: null });
  assert.deepEqual(h.alerts.get(), { settings: DEFAULTS, temps: true, cpuTemp: true, gpuTemp: false });
  await h.run(1, { cpuT: null, gpuT: 40 });
  assert.deepEqual([h.alerts.get().cpuTemp, h.alerts.get().gpuTemp], [true, true]);
  await h.pass(2 * MIN);
  assert.deepEqual([h.alerts.get().cpuTemp, h.alerts.get().gpuTemp], [false, true]);
  await h.pass(1);
  assert.equal(h.alerts.get().temps, false);
});

test('settings: a good patch is saved and returned', () => {
  const h = rig();
  const next = h.alerts.set({ hot: { limit: 105 }, low: { on: false, limit: 5 }, charged: { limit: 60 }, power: { on: false }, extra: 1 });
  const want = { hot: { on: true, limit: 105 }, low: { on: false, limit: 5 }, charged: { on: true, limit: 60 }, power: { on: false }, hidden: { on: true } };
  assert.deepEqual(next, want);
  assert.deepEqual(h.saved, [want]);
  assert.deepEqual(h.alerts.get().settings, want);
  next.hot.limit = 1; h.alerts.get().settings.low.limit = 1; // copies
  assert.deepEqual(h.alerts.get().settings, want);
});

test('settings: hostile patches are refused or ignored', () => {
  const h = rig();
  const bad: unknown[] = [undefined, null, 1, 'x', [], { hot: null }, { hot: 90 }, { hot: [] }, { hot: { on: 'yes' } }, { hot: { on: 1 } }, { power: { on: null } },
    { hot: { limit: 69 } }, { hot: { limit: 106 } }, { hot: { limit: '90' } }, { hot: { limit: 90.5 } }, { hot: { limit: NaN } }, { hot: { limit: Infinity } },
    { low: { limit: 4 } }, { low: { limit: 51 } }, { charged: { limit: 59 } }, { charged: { limit: 101 } },
    { low: { limit: 30 }, charged: { limit: 101 } }];
  for (const p of bad) assert.throws(() => h.alerts.set(p), { message: "That limit isn't allowed." }, JSON.stringify(p));
  const ignored = [{}, { nothing: { on: false } }, JSON.parse('{"__proto__":{"hot":{"on":false}}}'), JSON.parse('{"hot":{"__proto__":{"limit":1}}}'), { constructor: 1 }, { power: { limit: 3 } }];
  for (const p of ignored) h.alerts.set(p);
  assert.deepEqual(h.alerts.get().settings, DEFAULTS);
  assert.equal(({} as Record<string, unknown>).on, undefined);
});

test('settings: a failed save keeps the old values', async () => {
  const h = rig({ save: () => { throw new Error('disk full'); } });
  assert.throws(() => h.alerts.set({ hot: { on: false, limit: 70 } }), { message: "Couldn't save the alert settings." });
  assert.deepEqual(h.alerts.get().settings, DEFAULTS);
  await h.run(3, { cpuT: 80 });
  assert.equal(h.sent.length, 0);
});

test('settings: a damaged block falls back to defaults, value by value', () => {
  for (const v of [undefined, null, 'x', 5, []]) assert.deepEqual(readAlertSettings(v), DEFAULTS);
  assert.deepEqual(readAlertSettings({ hot: { on: false, limit: 500 }, low: 'no', charged: { on: 'x', limit: 80 } }),
    { ...DEFAULTS, hot: { on: false, limit: 90 }, charged: { on: true, limit: 80 } });
});

test('commands: alerts.get, alerts.set, alerts.test; Rabtix sleep and shutdown are its own', async () => {
  for (const cmd of ['alerts.get', 'alerts.set', 'alerts.test']) assert.ok(parseClientMsg(JSON.stringify({ type: 'cmd', id: 1, cmd })));
  const h = rig();
  const d = createDispatcher(fakeControls(), { alerts: h.alerts });
  assert.deepEqual(await d('alerts.get'), h.alerts.get());
  assert.equal(((await d('alerts.set', { alerts: { hot: { limit: 80 } } })) as AlertSettings).hot.limit, 80);
  await assert.rejects(d('alerts.set', {}), { message: "That limit isn't allowed." });
  await d('alerts.test');
  assert.deepEqual(h.kinds(), ['test']);
  await d('pc.sleep');
  h.alerts.event('sleep');
  await h.pass(MIN);
  await d('pc.shutdown');
  h.alerts.event('shutdown');
  assert.deepEqual(h.kinds(), ['test']);
  await assert.rejects(createDispatcher(fakeControls())('alerts.get'), { message: 'Alerts are not available on this laptop.' });
});

test('a whole day of readings gives exactly these alerts', async () => {
  const h = rig();
  // One reading every 15 s. Times are minutes after midnight.
  const day = (m: number): R => {
    const r: R = { cpuT: 55, gpuT: 45, bat: 100, plugged: true, top: null };
    if (m >= 60 && m < 120) { r.plugged = false; r.bat = 100 - Math.floor(m - 60); }             // unplugged, 100 -> 41
    if (m >= 120 && m < 150) { r.plugged = false; r.bat = 40 - Math.floor(m - 120); }            // 40 -> 11
    if (m >= 150 && m < 240) { r.bat = Math.min(100, 11 + Math.floor(m - 150) * 2); }            // charging, full at 195
    if (m >= 300 && m < 330) { r.cpuT = m < 301 || m % 1 < 0.5 ? 91 : 89; r.top = 'Blender'; }              // hot for a minute, then 91/89
    if (m >= 400 && m < 460) { r.cpuT = 94; r.gpuT = 92; r.top = 'Blender'; }                    // an hour hot
    if (m >= 600 && m < 602) { r.gpuT = 96; r.top = 'Game'; }
    if (m >= 602 && m < 603) r.gpuT = null;
    if (m >= 700 && m < 710) { r.bat = null; }
    if (m >= 800 && m < 900) { r.plugged = null; r.bat = 8; }
    return r;
  };
  for (let i = 0; i < 24 * 240; i++) {
    const m = i / 4;
    if (m >= 1000 && m < 1180) { if (i === 4000) h.alerts.event('sleep'); h.now = START + (i + 1) * 15 * S; continue; } // asleep 3 h
    if (m === 1180) h.alerts.event('resume');
    await h.read(m >= 1180 && m < 1181 ? { cpuT: 93, bat: 100 } : day(m));
    await h.pass(15 * S);
  }
  h.alerts.event('shutdown');
  const hm = (at: number) => new Date(at).toISOString().slice(11, 19);
  assert.deepEqual(h.sent.map((a) => `${hm(a.at)} ${a.title} ${a.text}`.trimEnd()), [
    '02:20:00 Laptop battery low 20% left.',
    '03:15:00 Laptop charged 100%.',
    '05:00:30 Laptop is hot Processor at 91 °C. Busiest: Blender.',
    '06:40:30 Laptop is hot Processor at 94 °C. Busiest: Blender.',
    '10:00:30 Laptop is hot Graphics card at 96 °C. Busiest: Game.',
    '16:40:00 Laptop is going to sleep.',
    '19:40:30 Laptop is hot Processor at 93 °C.',
    '00:00:00 Laptop is shutting down.',
  ]);
});

test('episode: a steady hot processor and a swinging graphics card give one alert each', async () => {
  const h = rig();
  await h.run(20, { cpuT: 95, gpuT: 80 });
  for (let k = 0; k < 6; k++) { await h.run(40, { cpuT: 95, gpuT: 91 }); await h.run(20, { cpuT: 95, gpuT: 84 }); }
  assert.deepEqual(h.texts(), ['Processor at 95 °C.', 'Graphics card at 91 °C.']);
});

test('episode: it ends only when every readable part is 5 below; then each may alert again', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95 });
  await h.run(20, { cpuT: 95 }, 30 * S);
  await h.run(1, { cpuT: 85, gpuT: 86 });
  await h.run(3, { cpuT: 95 });
  assert.equal(h.sent.length, 1);
  await h.run(1, { cpuT: 85, gpuT: null }); // the card can't be read: it doesn't hold the episode open
  await h.run(3, { cpuT: 95 });
  assert.equal(h.sent.length, 2);
  await h.run(20, { cpuT: 95 }, 30 * S);
  await h.run(1, { cpuT: null, gpuT: null }); // nothing readable ends nothing
  await h.run(3, { cpuT: 95 });
  assert.equal(h.sent.length, 2);
});

test('restart: nothing is repeated, the last alert can still be collected, numbers keep rising', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95, bat: 15, plugged: false });
  h.alerts.event('shutdown');
  const ids = h.sent.map((a) => a.id);
  assert.deepEqual(h.kinds(), ['low', 'hot', 'shutdown']);
  let next = h.restart(20 * MIN);
  await next.run(8, { cpuT: 95, bat: 14, plugged: false });
  assert.deepEqual(next.sent, []);
  next = next.restart(MIN);
  await next.run(8, { cpuT: 95, bat: 13, plugged: false });
  assert.deepEqual(next.sent, []);
  const soon = h.restart(MIN);
  assert.deepEqual(soon.alerts.missed(0), h.sent.slice(0, 2)); // not "shutting down": it has started again
  assert.deepEqual(soon.alerts.missed(ids[0]), h.sent.slice(1, 2));
  soon.alerts.event('shutdown'); // within 10 minutes of the last
  assert.deepEqual(soon.sent, []);
  const back = h.restart(-5.5 * HOUR); // the clock was corrected backwards
  back.alerts.test();
  assert.ok(back.sent[0].id > Math.max(...ids));
  assert.deepEqual(back.alerts.missed(Math.max(...ids)), back.sent);
});

test('restart: a state over 12 h old does not silence a real alert', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95, bat: 15, plugged: false });
  const next = h.restart(12 * HOUR + MIN);
  await next.run(3, { cpuT: 95, bat: 15, plugged: false });
  assert.deepEqual(next.kinds().sort(), ['hot', 'low']);
  assert.ok(next.sent[0].id > h.sent.at(-1)!.id);
});

test('restart: a long quiet run keeps its state fresh', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95 });
  await h.run(13 * 60, { cpuT: 95 }, 30 * S);
  await h.run(13 * 60, { cpuT: 95 }, MIN / 2);
  const next = h.restart(MIN);
  await next.run(3, { cpuT: 95 });
  assert.deepEqual(next.sent, []);
});

test('restart: a low battery already told counts for an hour only', async () => {
  for (const [later, kinds] of [[59 * MIN, []], [HOUR, ['low']], [-MIN, ['low']]] as const) {
    const h = rig();
    await h.run(1, { bat: 15, plugged: false });
    const next = h.restart(later - 0);
    await next.run(3, { bat: 15, plugged: false });
    assert.deepEqual(next.kinds(), kinds, String(later / MIN));
  }
});

test('restart: what is 5 below, or recovered, at the first reading is ready again', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95, bat: 15, plugged: false });
  const next = h.restart(20 * MIN);
  await next.run(1, { cpuT: 85, bat: 25, plugged: false });
  await next.run(3, { cpuT: 95, bat: 20, plugged: false });
  assert.deepEqual(next.kinds().sort(), ['hot', 'low']);
});

test('restart: the first reading re-arms only with the normal margins', async () => {
  const h = rig();
  await h.run(3, { cpuT: 91, bat: 20, plugged: false });
  const next = h.restart(12 * MIN);
  await next.run(1, { cpuT: 89, bat: 21, plugged: false }); // under the limits, but not by the margin
  await next.run(3, { cpuT: 91, bat: 20, plugged: false });
  assert.deepEqual(next.sent, []);
});

test('restart: a limit changed in config.json meanwhile starts that alert afresh', async () => {
  const h = rig();
  await h.run(1, { bat: 15, plugged: false });
  const next = h.restart(MIN, { settings: { low: { on: true, limit: 30 } } });
  await next.run(1, { bat: 15, plugged: false });
  assert.deepEqual(next.kinds(), ['low']);
});

test('restart: a heat alert still waiting for the program name is not counted as sent', async () => {
  const h = rig({ top: () => new Promise(() => {}) });
  await h.run(3, { cpuT: 95 });
  await h.read({ cpuT: 95, bat: 15, plugged: false }); // something else gets saved meanwhile
  const next = h.restart(S, { top: () => Promise.resolve(null) });
  await next.run(3, { cpuT: 95 });
  assert.deepEqual(next.kinds(), ['hot']);
});

test('restart: a damaged state is a fresh start, and saving that fails never holds an alert up', async () => {
  for (const state of [undefined, null, 5, 'x', [], {}, { v: 1 }, { v: 1, savedAt: 'x', lastId: 1e300, sent: 7, kept: [null, { id: 'a' }] },
    { v: 1, savedAt: START, lastId: -5, sent: { low: 'soon' }, fired: null, lowArmed: 'no', settings: null, kept: 'all' }]) {
    const h = rig({ state });
    await h.run(1, { bat: 15, plugged: false });
    assert.deepEqual(h.kinds(), ['low'], JSON.stringify(state));
    assert.deepEqual(h.alerts.missed(0), h.sent);
    assert.ok(h.sent[0].id > START && h.sent[0].id < START + HOUR);
  }
  const h = rig({ saveState: () => { throw new Error('disk full'); } });
  h.alerts.test();
  assert.equal(h.sent.length, 1);
});

test('missed: a wall clock that jumps forward does not drop a fresh alert', async () => {
  const h = rig();
  h.alerts.test();
  h.now = h.now + HOUR;
  assert.equal(h.alerts.missed(0).length, 1);
  await h.pass(30 * MIN);
  assert.equal(h.alerts.missed(0).length, 0);
});

test('a cancelled or failed shutdown is not treated as the owner\'s own', async () => {
  const h = rig();
  let fail = false;
  const controls = { ...fakeControls(), sleep: async () => { if (fail) throw new Error('no'); }, shutdown: async () => { if (fail) throw new Error('no'); } };
  const d = createDispatcher(controls, { alerts: h.alerts, cooldownMs: 0 });
  await d('pc.shutdown');
  await d('pc.cancelShutdown');
  h.alerts.event('shutdown');
  assert.deepEqual(h.kinds(), ['shutdown']);
  await h.pass(11 * MIN);
  fail = true;
  await assert.rejects(d('pc.sleep'));
  h.alerts.event('sleep');
  assert.deepEqual(h.kinds(), ['shutdown', 'sleep']);
  await h.pass(11 * MIN);
  fail = false;
  await d('pc.shutdown');
  fail = true;
  await assert.rejects(d('pc.sleep')); // does not undo the shutdown that did start
  h.alerts.event('shutdown');
  assert.equal(h.sent.length, 2);
});

test('episode: a failed reading does not end it while the part was read in the last 2 minutes', async () => {
  const h = rig();
  for (let i = 0; i < 5; i++) { // 80 minutes, one failed processor reading every 16
    await h.run(63, { cpuT: 95, gpuT: 45 });
    await h.run(1, { cpuT: null, gpuT: 45 });
  }
  assert.equal(h.sent.length, 1);
});

test('episode: a part unread for 2 minutes no longer holds it open', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95, gpuT: 45 });
  await h.run(8, { cpuT: null, gpuT: 45 }); // 2 minutes: still counts
  await h.run(40, { cpuT: 95, gpuT: 45 });
  assert.equal(h.sent.length, 1);
  await h.run(9, { cpuT: null, gpuT: 45 });
  await h.run(3, { cpuT: 95, gpuT: 45 });
  assert.equal(h.sent.length, 2);
});

test('episode: after a restart a part not yet read counts for 2 minutes', async () => {
  const h = rig();
  await h.run(3, { cpuT: 95 });
  const next = h.restart(12 * MIN);
  await next.run(1, { cpuT: null, gpuT: 45 });
  await next.run(3, { cpuT: 95, gpuT: 45 });
  assert.deepEqual(next.sent, []);
});

test('the 10-minute rule holds through a clock set back', async () => {
  const h = rig();
  h.alerts.event('sleep');
  await h.run(3, { cpuT: 95 });
  h.now = h.now - HOUR;
  await h.run(1, { cpuT: 50 });
  await h.run(4, { cpuT: 95 });
  h.alerts.event('sleep');
  assert.deepEqual(h.kinds(), ['sleep', 'hot']);
  await h.run(40, { cpuT: 50 }); // 10 real minutes
  h.alerts.event('sleep');
  assert.deepEqual(h.kinds(), ['sleep', 'hot', 'sleep']);
});

test('the 10-minute rule counts time asleep, also with the clock set back meanwhile', async () => {
  const h = rig();
  h.alerts.event('sleep');
  await h.pass(MIN);
  h.now = h.now + 10 * MIN; // asleep: the monotonic clock stands still
  h.alerts.event('sleep');
  assert.equal(h.sent.length, 2);
  h.now = h.now - HOUR;
  await h.run(1);
  h.now = h.now + 10 * MIN;
  h.alerts.event('sleep');
  assert.equal(h.sent.length, 3);
});

test('the 10-minute rule after a restart also runs on the monotonic clock', async () => {
  const h = rig();
  h.alerts.event('sleep');
  const next = h.restart(MIN);
  next.now = next.now - HOUR;
  next.alerts.event('sleep');
  assert.deepEqual(next.sent, []);
});
