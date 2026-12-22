import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCollector, type CollectorDeps } from '../src/collect.ts';

const GPU = { name: 'RTX', load: 30, temp: 55, vramUsed: 1, vramTotal: 2, fan: null, power: null };

const core = () => ({ times: { user: 1000, nice: 0, sys: 0, idle: 1000, irq: 0 } });

function setup(over: Partial<Record<keyof CollectorDeps['si'], () => Promise<unknown>>> = {}, deps: Partial<CollectorDeps> = {}) {
  const calls: Record<string, number> = {};
  let t = 1_000_000;
  const count = <T>(name: string, fn: () => Promise<T>) => () => { calls[name] = (calls[name] ?? 0) + 1; return fn(); };
  const si: Record<string, () => Promise<unknown>> = {
    currentLoad: async () => ({ currentLoad: 41.6 }),
    mem: async () => ({ active: 4, total: 16 }),
    networkStats: async () => [{ rx_sec: 10, tx_sec: 1 }, { rx_sec: 5, tx_sec: null }],
    fsSize: async () => [{ mount: 'C:', used: 3, size: 9 }],
    battery: async () => [{ percent: 71.6, isCharging: false, acConnected: true }],
    processes: async () => ({ list: [
      { pid: 7, name: 'low.exe', cpu: 1, memRss: 1 },
      { pid: 0, name: 'System Idle Process', cpu: 80, memRss: 0 },
      { pid: 9, name: 'Blender.EXE', cpu: 44.44, memRss: 2 },
    ] }),
    ...over,
  };
  for (const k of Object.keys(si)) si[k] = count(k, si[k]);
  // os.cpus(): cumulative ms per core. run(busy, idle) moves every core on.
  let cores = [core(), core()];
  const run = (busy: number, idle: number) => { cores = cores.map((x) => ({ times: { ...x.times, user: x.times.user + busy, idle: x.times.idle + idle } })); };
  const setCores = (n: number) => { cores = Array.from({ length: n }, core); };
  const c = createCollector({
    si: si as unknown as CollectorDeps['si'],
    readGpu: count('gpu', async () => GPU),
    readLhm: count('lhm', async () => ({ temp: 63, power: 20 })),
    now: () => t,
    wait: async (ms) => { t += ms; },
    totalmem: () => 16,
    freemem: () => 12,
    cpus: (() => cores) as unknown as CollectorDeps['cpus'],
    ...deps,
  });
  return { c, calls, run, setCores, advance: (ms: number) => { t += ms; } };
}

test('light: a small reading, load and memory in percent', async () => {
  const { c, run } = setup();
  run(5, 7); // 41.7 % since the collector was made
  assert.deepEqual(await c.light({ gpu: true }), { t: 1_000_000, cpu: 42, cpuTemp: 63, gpu: 30, gpuTemp: 55, ram: 25, battery: { percent: 72, plugged: true } });
});

test('light: CPU load over its own interval, whatever full() does in between', async () => {
  const { c, calls, run } = setup();
  const load = async () => (await c.light({ gpu: false })).cpu;
  run(30, 70);
  assert.equal(await load(), 30);
  assert.equal(calls.currentLoad, undefined);
  run(900, 100);
  await c.full(); // uses si.currentLoad, leaves light's snapshot alone
  run(100, 900);
  assert.equal(await load(), 50);
});

test('light: no time passed or a changed core count keeps the last load, never NaN', async () => {
  const { c, run, setCores } = setup();
  const load = async () => (await c.light({ gpu: false })).cpu;
  assert.equal(await load(), 0); // nothing measured yet
  run(60, 40);
  assert.equal(await load(), 60);
  assert.equal(await load(), 60); // zero delta
  setCores(4);
  assert.equal(await load(), 60); // not comparable with two cores
  run(20, 80);
  assert.equal(await load(), 20);
  setCores(0);
  assert.equal(await load(), 20);
  assert.equal(await load(), 20);
});

test('light: gpu false never reads the graphics card', async () => {
  const { c, calls, advance } = setup();
  for (let i = 0; i < 5; i++) { const r = await c.light({ gpu: false }); assert.equal(r.gpu, null); assert.equal(r.gpuTemp, null); advance(30_000); }
  assert.equal(calls.gpu, undefined);
  assert.equal(calls.processes, undefined);
});

test('light: battery is read at most every 60 s', async () => {
  const { c, calls, advance } = setup();
  for (let i = 0; i < 4; i++) { await c.light({ gpu: false }); advance(15_000); }
  assert.equal(calls.battery, 1);
  await c.light({ gpu: false }); // 60 s after the first
  assert.equal(calls.battery, 2);
  advance(-3_600_000); // clock moved back: read again, don't stick on the old value for an hour
  await c.light({ gpu: false });
  assert.equal(calls.battery, 3);
});

test('light: failing sensors give null, not a rejection, and a failing battery is not retried early', async () => {
  const fail = async () => { throw new Error('nope'); };
  const { c, calls } = setup({ battery: fail }, { readGpu: fail, readLhm: fail });
  const r = await c.light({ gpu: true });
  assert.deepEqual([r.cpuTemp, r.gpu, r.gpuTemp, r.battery], [null, null, null, null]);
  await c.light({ gpu: true });
  assert.equal(calls.battery, 1);
});

test('light: no battery on a desktop', async () => {
  assert.equal((await setup({ battery: async () => [] }).c.light({ gpu: false })).battery, null);
});

test('topProgram: busiest program without .exe, never the idle process', async () => {
  assert.equal(await setup().c.topProgram(), 'Blender');
  const p = (pid: number, name: string, cpu: number) => ({ pid, name, cpu, memRss: 1 });
  const many = async () => ({ list: [p(1, 'Blender.exe', 30), p(2, 'chrome.exe', 20), p(3, 'Chrome.EXE', 15), p(4, 'CHROME', 1), p(0, 'System Idle Process', 90)] });
  assert.equal(await setup({ processes: many }).c.topProgram(), 'chrome'); // 36 % together
  assert.equal(await setup({ processes: async () => ({ list: [p(0, 'System Idle Process', 90)] }) }).c.topProgram(), null);
  assert.equal(await setup({ processes: async () => ({ list: [] }) }).c.topProgram(), null);
  assert.equal(await setup({ processes: async () => { throw new Error('nope'); } }).c.topProgram(), null);
});

test("full: today's fields, plus battery.plugged", async () => {
  const { c } = setup();
  assert.deepEqual(await c.full(), {
    ts: 1_000_000,
    cpu: { load: 42, temp: 63, power: 20 },
    ram: { used: 4, total: 16 },
    gpu: GPU,
    disk: { used: 3, total: 9 },
    net: { rx: 15, tx: 1 },
    battery: { percent: 72, charging: false, plugged: true },
    procs: [
      { name: 'Blender.EXE', cpu: 44.4, mem: 2048 },
      { name: 'low.exe', cpu: 1, mem: 1024 },
    ],
  });
});

test('full: battery keeps its 10 s refresh; a failing disk or process list does not lose the tick', async () => {
  const { c, calls, advance } = setup();
  await c.full(); advance(9_000); await c.full();
  assert.equal(calls.battery, 1);
  advance(2_000); await c.full();
  assert.equal(calls.battery, 2);
  const fail = async () => { throw new Error('nope'); };
  const s = await setup({ fsSize: fail, processes: fail }).c.full();
  assert.equal(s.disk, null);
  assert.deepEqual(s.procs, []);
});

// Slow reads on a simulated clock: nothing settles until tick() moves time past it.
function slow() {
  let t = 0;
  const due: { at: number; done: () => void }[] = [];
  const after = <T>(ms: number, v: T) => new Promise<T>((resolve) => due.push({ at: t + ms, done: () => resolve(v) }));
  const flush = () => new Promise((r) => setImmediate(r));
  const tick = async (ms: number) => {
    for (const end = t + ms; t < end;) {
      t += 100;
      for (const d of due.filter((x) => x.at <= t)) { due.splice(due.indexOf(d), 1); d.done(); }
      await flush();
    }
  };
  return { now: () => t, after, tick, flush };
}

test('full: a 3.5 s process list never holds up the 1 Hz tick once there is one', async () => {
  const clock = slow();
  let reads = 0;
  const { c } = setup({ processes: () => clock.after(3_500, { list: [{ pid: 1, name: `read${++reads}.exe`, cpu: 1, memRss: 1 }] }) }, { now: clock.now });
  const first = c.full();
  await clock.tick(3_500);
  assert.equal((await first).procs[0].name, 'read1.exe');
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    let got: string | undefined;
    void c.full().then((s) => { got = s.procs[0].name; });
    await clock.flush();
    assert.ok(got, `tick ${i} waited for the process list`);
    seen.add(got);
    await clock.tick(1_000);
  }
  assert.ok(seen.size >= 4 && reads <= 6, `${seen.size} lists from ${reads} reads`); // 3.5 s to read, then good for 3 s
});

test('full and light together share one battery and sensor read', async () => {
  const { c, calls } = setup();
  const [f, l] = await Promise.all([c.full(), c.light({ gpu: false })]);
  assert.deepEqual([calls.battery, calls.lhm, calls.currentLoad, calls.mem], [1, 1, 1, 1]);
  assert.equal(f.battery?.percent, l.battery?.percent);
  assert.equal(f.cpu.temp, l.cpuTemp);
});

test('a read that never comes back is given up after 30 s, not shared for ever', async () => {
  let reads = 0;
  const { c, advance } = setup({}, { readLhm: () => (++reads === 1 ? new Promise(() => {}) : Promise.resolve({ temp: 50, power: 1 })) });
  void c.light({ gpu: false });
  advance(31_000);
  assert.equal((await c.light({ gpu: false })).cpuTemp, 50);
});

test('full: failing LibreHardwareMonitor or graphics card gives nulls, the tick still arrives', async () => {
  const fail = async () => { throw new Error('nope'); };
  const s = await setup({}, { readGpu: fail, readLhm: fail }).c.full();
  assert.deepEqual([s.gpu, s.cpu.temp, s.cpu.power, s.cpu.load], [null, null, null, 42]);
});

test('light: memory comes from the OS, without a query', async () => {
  const { c, calls } = setup({}, { totalmem: () => 1000, freemem: () => 250 });
  assert.equal((await c.light({ gpu: false })).ram, 75);
  assert.equal(calls.mem, undefined);
});

test('battery: an injected power source wins, and si.battery is not asked', async () => {
  let p: { percent: number | null; plugged: boolean } | null = { percent: 99.6, plugged: true };
  const { c, calls } = setup({}, { power: () => p });
  assert.deepEqual((await c.light({ gpu: false })).battery, { percent: 100, plugged: true });
  assert.deepEqual((await c.full()).battery, { percent: 100, charging: false, plugged: true });
  p = { percent: 40, plugged: true };
  assert.deepEqual((await c.full()).battery, { percent: 40, charging: true, plugged: true });
  p = { percent: 4, plugged: false };
  assert.deepEqual((await c.light({ gpu: false })).battery, { percent: 4, plugged: false });
  p = { percent: null, plugged: true }; // a desktop
  assert.equal((await c.light({ gpu: false })).battery, null);
  assert.equal((await c.full()).battery, null);
  assert.equal(calls.battery, undefined);
  p = null; // nothing from it yet: fall back
  assert.equal((await c.light({ gpu: false })).battery?.percent, 72);
  assert.equal(calls.battery, 1);
});

test('battery from si: a level that is missing is unknown, not 0 %', async () => {
  const read = async (b: object) => (await setup({ battery: async () => [{ isCharging: false, acConnected: false, ...b }] }).c.light({ gpu: false })).battery;
  for (const percent of [null, undefined, NaN, '50', 0]) assert.equal(await read({ percent, currentCapacity: 0 }), null, String(percent));
  assert.deepEqual(await read({ percent: 0, currentCapacity: 300 }), { percent: 0, plugged: false });
});

test('battery from si: plugged only when it can be told', async () => {
  // Windows: acConnected is "isCharging || status 2", so low/critical on battery reads as connected,
  // and a full battery on the charger reads as not connected.
  const read = async (percent: number, acConnected: boolean) => {
    const { c } = setup({ battery: async () => [{ percent, acConnected, isCharging: acConnected }] });
    return [(await c.light({ gpu: false })).battery!.plugged, (await c.full()).battery!.plugged];
  };
  assert.deepEqual(await read(80, true), [true, true]);
  assert.deepEqual(await read(12, true), [null, undefined]);
  assert.deepEqual(await read(50, true), [null, undefined]);
  assert.deepEqual(await read(12, false), [false, false]);
  assert.deepEqual(await read(59, false), [false, false]);
  // at 60 % and over it may be a charger held back to spare the battery
  assert.deepEqual(await read(60, false), [null, undefined]);
  assert.deepEqual(await read(80, false), [null, undefined]);
  assert.deepEqual(await read(100, false), [null, undefined]);
  assert.deepEqual(await read(95, false), [null, undefined]);
});

// si's per-process CPU covers the time since its previous call.
function processClock() {
  const log: string[] = [];
  let t = 1_000_000, reads = 0, last = 0;
  const made = setup({ processes: async () => {
    const covers = reads++ ? t - last : Infinity;
    last = t; log.push('read');
    return { list: [{ pid: 1, name: covers <= 10_000 ? 'now.exe' : 'lifetime.exe', cpu: 50, memRss: 1 }] };
  } }, { now: () => t, wait: async (ms) => { log.push(`wait ${ms}`); t += ms; } });
  return { ...made, log, advance: (ms: number) => { t += ms; } };
}

test('topProgram: after a long quiet spell it takes a baseline, waits 2 s and reads again', async () => {
  const { c, log, advance } = processClock();
  assert.equal(await c.topProgram(), 'now');
  assert.deepEqual(log.splice(0), ['read', 'wait 2000', 'read']);
  advance(3_600_000);
  assert.equal(await c.topProgram(), 'now');
  assert.deepEqual(log.splice(0), ['read', 'wait 2000', 'read']);
  advance(5_000);
  assert.equal(await c.topProgram(), 'now'); // recent enough: one read
  assert.deepEqual(log.splice(0), ['read']);
});

test("topProgram: a recent list that itself covers hours (a phone's first tick) is read again", async () => {
  const { c, log, advance } = processClock();
  await c.topProgram();
  advance(3_600_000);
  await c.full(); // serves the old list and starts a read covering the whole hour
  advance(1_000); log.length = 0;
  assert.equal(await c.topProgram(), 'now');
  assert.deepEqual(log, ['wait 2000', 'read']);
});

test('topProgram: never two baselines at once', async () => {
  const { c, log } = processClock();
  assert.deepEqual(await Promise.all([c.topProgram(), c.topProgram()]), ['now', 'now']);
  assert.deepEqual(log, ['read', 'wait 2000', 'read']);
});

test('whoever is waiting on a hung read is let go when it is given up', async () => {
  const given: (() => void)[] = [];
  const hang = () => new Promise<never>(() => {});
  const { c } = setup({ processes: hang, battery: hang }, { readLhm: hang, limit: (fn) => { given.push(fn); return () => {}; } });
  let light: unknown, full: unknown, top: unknown = 'waiting';
  void c.light({ gpu: false }).then((r) => { light = r; });
  void c.full().then((r) => { full = r; });
  void c.topProgram().then((r) => { top = r; });
  const settle = () => new Promise((r) => setImmediate(r));
  for (let i = 0; i < 4; i++) { await settle(); for (const give of given.splice(0)) give(); }
  await settle();
  assert.equal((light as { cpuTemp: unknown; battery: unknown }).cpuTemp, null);
  assert.equal((light as { battery: unknown }).battery, null);
  assert.deepEqual((full as { procs: unknown }).procs, []);
  assert.equal(top, null);
});
