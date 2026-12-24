import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNetRate } from '../src/net.ts';
import { oneShell, siPool } from '../src/si.ts';

test("systeminformation's PowerShell pool is where si.ts looks for it (an update that moves it would bring back four)", () => {
  assert.equal(siPool()?.size, 4);
});

test('one PowerShell instead of four, and none after a quiet minute', async () => {
  const pool = { size: 4, stops: 0, async stop() { this.stops++; } }, timers = new Map<number, () => void>();
  let id = 0;
  const ask = oneShell(pool, (fn, ms) => { assert.equal(ms, 60_000); timers.set(++id, fn); return id; }, (h) => { timers.delete(h as number); });
  assert.equal(pool.size, 1);
  let done = () => {};
  const slow = ask(() => new Promise<void>((r) => { done = r; }));
  assert.equal(await ask(async () => 5), 5);
  assert.equal(timers.size, 0, 'never while a question is out');
  done(); await slow;
  assert.equal(timers.size, 1);
  await assert.rejects(ask(async () => { throw new Error('x'); }));
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.equal(pool.stops, 1);
});

test('network speed: from the counters, the busiest connection, nothing on a first look or a restart', async () => {
  let t = 1000, next: unknown = null;
  const rate = createNetRate(async () => next, () => t);
  const at = async (ms: number, v: unknown) => { t += ms; next = v; return rate(); };
  assert.deepEqual(await at(0, { id: 'wifi', rx: 1000, tx: 500 }), { rx: 0, tx: 0 });
  assert.deepEqual(await at(2000, { id: 'wifi', rx: 5000, tx: 700 }), { rx: 2000, tx: 100 });
  assert.deepEqual(await at(1000, [{ id: 'wifi', rx: 8000, tx: 700 }, { id: 'vpn', rx: 9e9, tx: 0 }]), { rx: 3000, tx: 0 });
  assert.deepEqual(await at(1000, [{ id: 'wifi', rx: 9000, tx: 700 }, { id: 'vpn', rx: 9e9 + 900, tx: 0 }]), { rx: 1000, tx: 0 });
  assert.deepEqual(await at(1000, [{ id: 'wifi', rx: 10, tx: 0 }, null, { id: 5 }]), { rx: 0, tx: 0 });
  assert.deepEqual(await at(1000, null), { rx: 0, tx: 0 });
});
