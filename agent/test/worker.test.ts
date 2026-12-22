import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from '../src/worker.ts';

const mk = (timeoutMs = 300) => createWorker(process.execPath, ['test/fixtures/echo-worker.mjs'], { timeoutMs });

test('matches concurrent replies to the right caller', async () => {
  const w = mk();
  const [a, b] = await Promise.all([w.call('volume', 10), w.call('brightness', 20)]);
  assert.deepEqual(a, { op: 'volume', level: 10 });
  assert.deepEqual(b, { op: 'brightness', level: 20 });
  w.close();
});
test('extra fields (clipboard text/image) are passed through to the worker', async () => {
  const w = mk();
  assert.deepEqual(await w.call('clipSetText', undefined, { text: 'héllo\nworld' }), { op: 'clipSetText', text: 'héllo\nworld' });
  w.close();
});
test('worker-reported failure rejects with its message', async () => {
  const w = mk();
  await assert.rejects(w.call('fail'), /nope/);
  w.close();
});
test('no reply -> timeout rejection', async () => {
  const w = mk(100);
  await assert.rejects(w.call('hang'), /too long/);
  w.close();
});
test('worker dies -> pending call rejects, next call respawns it', async () => {
  const w = mk();
  await assert.rejects(w.call('die'), /stopped/);
  assert.deepEqual(await w.call('volume', 5), { op: 'volume', level: 5 });
  w.close();
});

test('writing to a helper that closed its input does not crash the agent', async () => {
  // child closes stdin but stays alive: the next write used to raise an unhandled EPIPE and kill the process
  const w = createWorker(process.execPath, ['-e', 'require("fs").closeSync(0); setTimeout(() => {}, 1500)'], { timeoutMs: 300 });
  await new Promise((r) => setTimeout(r, 300));
  await assert.rejects(w.call('x'), /too long|stopped|helper/);
  await new Promise((r) => setTimeout(r, 200)); // give a late EPIPE time to surface
  w.close();
});

test('fire writes one line, never rejects and adds no pending entry; a later call still gets its own reply', async () => {
  const w = mk();
  assert.equal(w.fire('move', { dx: 1, dy: 2 }), undefined);
  assert.equal(w.line('{"op":"plain"}'), undefined);
  assert.deepEqual(await w.call('volume', 7), { op: 'volume', level: 7 });
  w.close();
});
test('fire to a helper that died or closed its input does not crash; alive() reflects the process', async () => {
  const w = mk();
  assert.equal(w.alive(), false, 'not started yet');
  await assert.rejects(w.call('die'), /stopped/);
  assert.equal(w.alive(), false);
  w.fire('move', { dx: 1, dy: 1 }); // restarts the helper
  assert.equal(w.alive(), true);
  w.close();
  assert.equal(w.alive(), false);
  const w2 = createWorker(process.execPath, ['-e', 'require("fs").closeSync(0); setTimeout(() => {}, 800)'], { timeoutMs: 300 });
  w2.fire('a'); await new Promise((r) => setTimeout(r, 200)); w2.fire('b'); await new Promise((r) => setTimeout(r, 200));
  w2.close();
});
