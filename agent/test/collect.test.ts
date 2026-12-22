import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCollector, type CollectorDeps } from '../src/collect.ts';

const GPU = { name: 'RTX', load: 30, temp: 55, vramUsed: 1, vramTotal: 2, fan: null, power: null };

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
  const c = createCollector({
    si: si as unknown as CollectorDeps['si'],
    readGpu: count('gpu', async () => GPU),
    readLhm: count('lhm', async () => ({ temp: 63, power: 20 })),
    now: () => t,
    ...deps,
  });
  return { c, calls, advance: (ms: number) => { t += ms; } };
}

test('light: a small reading, load and memory in percent', async () => {
  const { c } = setup();
  assert.deepEqual(await c.light({ gpu: true }), { t: 1_000_000, cpu: 42, cpuTemp: 63, gpu: 30, gpuTemp: 55, ram: 25, battery: { percent: 72, plugged: true } });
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
      { name: 'System Idle Process', cpu: 80, mem: 0 },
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
