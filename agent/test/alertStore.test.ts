import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileAlertStore } from '../src/alertStore.ts';

const path = () => join(mkdtempSync(join(tmpdir(), 'alerts-')), 'alerts-state.json');

test('alert state: saved whole through a temporary file, the latest one winning', async () => {
  const file = path(), store = fileAlertStore(file);
  assert.equal(store.load(), undefined);
  store.save({ n: 1 });
  await store.flush();
  const first = statSync(file).ino;
  store.save({ n: 2 });
  store.save({ n: 3 });
  assert.equal(readFileSync(file, 'utf8'), '{"n":1}'); // saving does not block
  await store.flush();
  assert.deepEqual(fileAlertStore(file).load(), { n: 3 });
  assert.notEqual(statSync(file).ino, first);
  assert.equal(existsSync(`${file}.tmp`), false);
});

test('alert state: damaged or oversized is ignored; a failed write is kept for the next flush', async () => {
  const file = path(), store = fileAlertStore(file);
  for (const text of ['', '{"n":', JSON.stringify({ pad: 'x'.repeat(70_000) })]) {
    writeFileSync(file, text);
    assert.equal(store.load(), undefined);
  }
  mkdirSync(`${file}.tmp`);
  store.save({ n: 1 });
  await store.flush(); // does not throw
  const { rmdirSync } = await import('node:fs');
  rmdirSync(`${file}.tmp`);
  await store.flush();
  assert.deepEqual(store.load(), { n: 1 });
});

test('alert state: a failed write is tried again after 5 s, then 30 s, then every 5 minutes', async () => {
  const file = path(), timers: { fn: () => void; ms: number }[] = [];
  const store = fileAlertStore(file, (fn, ms) => { timers.push({ fn, ms }); return timers.length; });
  const settle = async () => { await new Promise((r) => setTimeout(r, 30)); };
  mkdirSync(`${file}.tmp`);
  store.save({ n: 1 });
  await settle();
  store.save({ n: 2 }); // a new save must not stack a second timer
  await settle();
  assert.deepEqual(timers.map((t) => t.ms), [5000]);
  for (const i of [0, 1, 2]) { timers[i].fn(); await settle(); }
  assert.deepEqual(timers.map((t) => t.ms), [5000, 30_000, 300_000, 300_000]);
  const { rmdirSync } = await import('node:fs');
  rmdirSync(`${file}.tmp`);
  timers[3].fn();
  await settle();
  assert.deepEqual(store.load(), { n: 2 });
  assert.equal(timers.length, 4);
  mkdirSync(`${file}.tmp`);
  store.save({ n: 3 });
  await settle();
  assert.equal(timers[4].ms, 5000, 'after a success the delays start over');
});
