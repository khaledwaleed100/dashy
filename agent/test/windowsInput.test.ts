import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { windowsInputSink } from '../src/windowsInput.ts';
import { createWorker, type Worker } from '../src/worker.ts';

// ---- fake timers + fake worker (no processes) ----
function fakeClock() {
  let t = 0, n = 1;
  const q = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => { const id = n++; q.set(id, { at: t + ms, fn }); return id; },
    clearTimer: (h: unknown) => { q.delete(h as number); },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const next = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        q.delete(next[0]); t = next[1].at; next[1].fn();
      }
      t = end;
    },
    pending: () => q.size,
  };
}
function fakeWorkers() {
  const log: unknown[][] = []; // [workerNo, kind, op, extra]
  let count = 0;
  const made: { dead: boolean; closed: boolean }[] = [];
  const spawn = (): Worker => {
    const no = ++count, st = { dead: false, closed: false };
    made.push(st);
    return {
      call: async (op, _l, extra) => { log.push([no, 'call', op, extra]); },
      fire: (op, extra) => { log.push([no, 'fire', op, extra]); },
      alive: () => !st.dead && !st.closed,
      close: () => { st.closed = true; log.push([no, 'close']); },
    };
  };
  return { spawn, log, made, count: () => count };
}
const flushPromises = () => new Promise((r) => setImmediate(r));

test('lazy start: no helper before the first call; one helper is reused', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  assert.equal(f.count(), 0);
  await s.key('a', []); await s.text('hi'); await s.key('b', ['ctrl']);
  assert.equal(f.count(), 1);
  assert.deepEqual(f.log, [[1, 'call', 'key', { key: 'a', mods: [] }], [1, 'call', 'text', { text: 'hi' }], [1, 'call', 'key', { key: 'b', mods: ['ctrl'] }]]);
});

test('100 moves inside one interval become one line with the summed delta; scroll is summed separately; zero sums write nothing', () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  for (let i = 0; i < 100; i++) { s.move(2, -1); s.scroll(0, 1); }
  assert.deepEqual(f.log, [], 'nothing yet');
  c.advance(16);
  assert.deepEqual(f.log, [[1, 'fire', 'move', { dx: 200, dy: -100 }], [1, 'fire', 'scroll', { dx: 0, dy: 100 }]]);
  f.log.length = 0;
  s.move(5, 5); s.move(-5, -5); s.scroll(3, 0); s.scroll(-3, 0);
  c.advance(16);
  assert.deepEqual(f.log, [], 'cancelling moves write nothing');
});

test('a button after pending moves writes the moves first; so do key and text', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  s.move(3, 4); s.scroll(0, 2); s.button('left', true);
  assert.deepEqual(f.log, [[1, 'fire', 'move', { dx: 3, dy: 4 }], [1, 'fire', 'scroll', { dx: 0, dy: 2 }], [1, 'fire', 'btn', { b: 'left', down: true }]]);
  f.log.length = 0;
  s.move(1, 1); const p = s.key('Enter', []);
  assert.deepEqual(f.log[0], [1, 'fire', 'move', { dx: 1, dy: 1 }]);
  await p;
  assert.equal(f.log[1][2], 'key');
  s.move(2, 2); await s.text('x');
  assert.equal(f.log[2][2], 'move'); assert.equal(f.log[3][2], 'text');
  c.advance(100);
  assert.equal(f.log.length, 4, 'the flush timer was cancelled, nothing is written twice');
});

test('idle close after idleMs, a fresh helper afterwards; a move after the close restarts the helper and its delta is kept', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  await s.key('a', []);
  c.advance(999); assert.equal(f.made[0].closed, false);
  c.advance(1); assert.equal(f.made[0].closed, true);
  s.move(7, 9); c.advance(16);
  assert.equal(f.count(), 2);
  assert.deepEqual(f.log.at(-1), [2, 'fire', 'move', { dx: 7, dy: 9 }]);
  assert.ok(!f.log.some((l) => l[0] === 2 && l[2] === 'release'), 'a clean idle close needs no release on the next helper');
  c.advance(1000); assert.equal(f.made[1].closed, true);
});

test('activity keeps the helper open; a held mouse button keeps it open', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  s.button('left', true);
  c.advance(5000); assert.equal(f.made[0].closed, false, 'button held');
  s.button('left', false);
  c.advance(999); assert.equal(f.made[0].closed, false);
  c.advance(1000); assert.equal(f.made[0].closed, true);
});

test('releaseAll: nothing to release and no helper -> no process; with a helper -> a release call; pending moves are dropped', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.releaseAll(); assert.equal(f.count(), 0);
  s.move(1, 1); await s.releaseAll();
  assert.equal(f.count(), 0, 'a pending move alone does not start a helper');
  await s.key('a', []); f.log.length = 0;
  s.move(1, 1); await s.releaseAll();
  assert.deepEqual(f.log, [[1, 'call', 'release', undefined]]);
  c.advance(100); assert.equal(f.log.length, 1, 'the dropped move is never written');
});

test('helper died: the new one gets release first, before the move, and nothing earlier is replayed', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.text('typed before'); s.button('right', true);
  f.log.length = 0;
  f.made[0].dead = true;
  s.move(4, 4); c.advance(16);
  await flushPromises();
  assert.deepEqual(f.log, [[1, 'call', 'release', undefined], [1, 'fire', 'move', { dx: 4, dy: 4 }]]);
});

test('a key during the restart waits for the release', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.log.length = 0; f.made[0].dead = true;
  await s.key('b', []);
  assert.deepEqual(f.log.map((l) => l[2]), ['release', 'key']);
});

// ---- real processes through the fixture ----
const fixture = 'test/fixtures/input-worker.mjs';
function real(timeoutMs = 400, idleMs?: number, clock?: ReturnType<typeof fakeClock>) {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-in-')), file = join(dir, 'log.jsonl');
  const sink = windowsInputSink({ spawn: () => createWorker(process.execPath, [fixture, file], { timeoutMs }), idleMs, ...(clock ?? {}) });
  const lines = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { pid: number; msg: Record<string, unknown> }) : []);
  return { sink, lines, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

test('real helper process: ordered key/text replies, lone surrogate text passes through intact', async () => {
  const r = real();
  await r.sink.text('مرحبا 😀'); await r.sink.key('Enter', []); await r.sink.text('\ud800x');
  await r.sink.releaseAll();
  assert.deepEqual(r.lines().map((l) => [l.msg.op, l.msg.text ?? l.msg.key]), [['text', 'مرحبا 😀'], ['key', 'Enter'], ['text', '\ud800x'], ['release', undefined]]);
  assert.equal(new Set(r.lines().map((l) => l.pid)).size, 1, 'one process');
  await r.sink.releaseAll(); r.sink.close(); r.done();
});

test('real helper process: a helper that dies is replaced; the new one starts with release, then the next call; the failed call is not retried', async () => {
  const r = real();
  await r.sink.key('a', []);
  await assert.rejects(r.sink.key('die' as 'a', []), /stopped|helper/);
  await r.sink.text('after');
  const l = r.lines();
  const pids = [...new Set(l.map((x) => x.pid))];
  assert.equal(pids.length, 2);
  const second = l.filter((x) => x.pid === pids[1]).map((x) => x.msg.op);
  assert.deepEqual(second, ['release', 'text']);
  assert.equal(l.filter((x) => x.msg.key === 'die').length, 1, 'never retried');
  await r.sink.releaseAll(); r.sink.close(); r.done();
});

test('real helper process: a helper that never replies rejects within the worker limit with the plain message, and the next call works', async () => {
  const r = real(200);
  const t = Date.now();
  await assert.rejects(r.sink.key('hang' as 'a', []), (e: Error) => e.message === 'The laptop took too long to respond.');
  assert.ok(Date.now() - t < 2000);
  await r.sink.text('still works');
  await r.sink.releaseAll(); r.sink.close(); r.done();
});

test('real helper process: moves reach the helper as summed lines without ids; idle close then restart keeps the delta', async () => {
  const c = fakeClock();
  const r = real(400, 1000, c);
  r.sink.move(1, 1); r.sink.move(2, 2); c.advance(16);
  await settle();
  c.advance(1000); // idle close
  r.sink.move(5, 6); c.advance(16);
  await settle();
  const l = r.lines();
  assert.deepEqual(l.map((x) => x.msg), [{ op: 'move', dx: 3, dy: 3 }, { op: 'move', dx: 5, dy: 6 }]);
  assert.equal(new Set(l.map((x) => x.pid)).size, 2);
  c.advance(1000); r.sink.close(); r.done();
});
