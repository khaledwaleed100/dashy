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
    now: () => t,
  };
}
function fakeWorkers() {
  const log: unknown[][] = []; // [workerNo, kind, op, extra]
  const raw: string[] = []; // the plain lines exactly as written; they are also logged as a 'fire' of move or scroll
  let count = 0;
  const made: { dead: boolean; closed: boolean; failRelease: number; timeoutRelease: number; hold: Promise<void> | null }[] = [];
  const spawn = (): Worker => {
    const no = ++count, st = { dead: false, closed: false, failRelease: 0, timeoutRelease: 0, hold: null as Promise<void> | null };
    made.push(st);
    // like the real Worker: writing to a dead helper starts a new process (dead clears); a release can be made to fail
    const revive = () => { if (st.dead) { st.dead = false; log.push([no, 'restart']); } };
    return {
      call: async (op, _l, extra) => {
        revive(); log.push([no, 'call', op, extra]);
        if (op === 'release' && st.hold) await st.hold; // a release that is slow
        if (op === 'release' && st.timeoutRelease > 0) { st.timeoutRelease--; throw new Error('The laptop took too long to respond.'); } // the helper is alive but silent
        if (op === 'release' && st.failRelease > 0) { st.failRelease--; st.dead = true; throw new Error('The helper process stopped unexpectedly.'); }
      },
      fire: (op, extra) => { revive(); log.push([no, 'fire', op, extra]); },
      line: (text) => {
        revive(); raw.push(text);
        const m = /^([ms]) (-?\d+) (-?\d+)$/.exec(text);
        assert.ok(m, `not a move or scroll line: ${text}`);
        log.push([no, 'fire', m[1] === 'm' ? 'move' : 'scroll', { dx: Number(m[2]), dy: Number(m[3]) }]);
      },
      alive: () => !st.dead && !st.closed,
      close: () => { st.closed = true; log.push([no, 'close']); },
    };
  };
  return { spawn, log, raw, made, count: () => count };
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

test('the first move is written in the same tick; 99 more inside 8 ms become one summed line; scroll is summed separately; zero sums write nothing', () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  for (let i = 0; i < 100; i++) { s.move(2, -1); s.scroll(0, 1); }
  assert.deepEqual(f.log, [[1, 'fire', 'move', { dx: 2, dy: -1 }]], 'only the first, without any timer');
  c.advance(7); assert.equal(f.log.length, 1, 'not before 8 ms');
  c.advance(1);
  assert.deepEqual(f.log.slice(1), [[1, 'fire', 'move', { dx: 198, dy: -99 }], [1, 'fire', 'scroll', { dx: 0, dy: 100 }]]);
  f.log.length = 0;
  s.move(5, 5); s.move(-5, -5); s.scroll(3, 0); s.scroll(-3, 0);
  c.advance(16);
  assert.deepEqual(f.log, [], 'cancelling moves write nothing');
});

test('a move after 8 quiet ms is written at once, also when the timer for an earlier one is late', () => {
  const f = fakeWorkers(), c = fakeClock();
  let late = 0; // Windows timers can fire several ms late: here they never fire, only the clock moves on
  const s = windowsInputSink({ spawn: f.spawn, ...c, now: () => c.now() + late });
  s.scroll(0, 1);
  assert.deepEqual(f.raw, ['s 0 1'], 'scroll too');
  c.advance(8); s.move(1, 1);
  assert.deepEqual(f.raw, ['s 0 1', 'm 1 1']);
  s.move(2, 2); late = 8; s.move(3, 3);
  assert.deepEqual(f.raw, ['s 0 1', 'm 1 1', 'm 5 5'], 'the overdue movement goes with it');
  c.advance(100);
  assert.equal(f.raw.length, 3, 'the late timer was cancelled: nothing twice');
});

test('a steady stream: at most one move line per 8 ms and the total is exact', () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  const at: number[] = []; let seen = 0;
  for (let i = 0; i < 400; i++) { s.move(1, -2); if (f.raw.length > seen) { seen = f.raw.length; at.push(c.now()); } c.advance(1); if (f.raw.length > seen) { seen = f.raw.length; at.push(c.now()); } }
  c.advance(8);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 8, `${at[i - 1]} -> ${at[i]}`);
  const sum = f.raw.map((l) => l.split(' ').slice(1).map(Number)).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]);
  assert.deepEqual(sum, [400, -800]);
});

test('move and scroll go out as plain integer lines; a button stays a JSON operation', () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  s.move(-12, 0); s.scroll(0, -3); s.button('left', true);
  assert.deepEqual(f.raw, ['m -12 0', 's 0 -3']);
  assert.deepEqual(f.log.at(-1), [1, 'fire', 'btn', { b: 'left', down: true }]);
});

test('close() drops the movement that was not written yet', () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  s.move(1, 1); s.move(9, 9); s.close(); c.advance(100);
  assert.deepEqual(f.raw, ['m 1 1']);
  assert.equal(f.count(), 1); assert.equal(c.pending(), 0);
});

test('a move at once after a quiet helper died: release first, then the move, then the click', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); c.advance(50); f.log.length = 0; f.made[0].dead = true;
  s.move(4, 4); // no timer involved
  s.move(1, 0); s.button('left', true); s.button('left', false);
  assert.deepEqual(f.log.map((l) => l[2]), [undefined, 'release'], 'nothing before the release has succeeded');
  await flushPromises();
  assert.deepEqual(f.log.slice(2).map((l) => [l[2], l[3]]), [['move', { dx: 5, dy: 4 }], ['btn', { b: 'left', down: true }], ['btn', { b: 'left', down: false }]]);
});

test('movement during a slow release is summed into the last waiting line of its kind, never across another operation; order and totals are kept', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.log.length = 0;
  let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
  const rel = s.releaseAll(); await flushPromises(); // the release is running now
  const many = (fn: () => void) => { for (let i = 0; i < 1000; i++) { fn(); c.advance(8); } };
  many(() => s.move(1, -1));
  s.button('left', true);
  many(() => s.move(2, 0));
  const k = s.key('b', []);
  many(() => s.move(3, 0));
  many(() => s.scroll(0, 1));
  many(() => s.move(0, 4));
  s.button('left', false);
  s.move(5, 5); c.advance(8); s.move(-5, -5); c.advance(8); // cancels out: nothing to write
  open(); await rel; await k; await flushPromises();
  assert.deepEqual(f.log.map((l) => [l[2], l[3]]), [
    ['release', undefined], ['move', { dx: 1000, dy: -1000 }], ['btn', { b: 'left', down: true }], ['move', { dx: 2000, dy: 0 }], ['key', { key: 'b', mods: [] }],
    ['move', { dx: 3000, dy: 0 }], ['scroll', { dx: 0, dy: 1000 }], ['move', { dx: 0, dy: 4000 }], ['btn', { b: 'left', down: false }],
  ]);
  c.advance(8); s.move(7, 7);
  assert.equal(f.raw.at(-1), 'm 7 7', 'after the gate a move is written at once again');
});

test('movement waiting for a helper that was replaced is not added to the movement for the new one', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.made[0].dead = true; c.advance(50);
  let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
  s.move(100, 100); // waits behind the release of the first helper
  s.close();
  c.advance(50); s.move(1, 2);
  open(); await flushPromises();
  assert.deepEqual(f.raw, ['m 1 2']);
});

test('movement dropped with a failed release takes nothing later with it', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); c.advance(50); f.made[0].dead = true; f.made[0].failRelease = 1;
  s.move(100, 100); await flushPromises(); // its release fails: dropped, as before
  c.advance(50); s.move(1, 2); c.advance(8); s.move(3, 3); await flushPromises();
  assert.deepEqual(f.raw, ['m 4 5']);
});

test('a first move followed by releaseAll: one helper, one release, and later movement dropped', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  s.move(1, 1); s.move(2, 2);
  await s.releaseAll();
  c.advance(100);
  assert.equal(f.count(), 1);
  assert.deepEqual(f.log, [[1, 'fire', 'move', { dx: 1, dy: 1 }], [1, 'call', 'release', undefined]]);
});

test('a move made the moment a release finishes does not overtake a click and a key that waited for it', async () => {
  for (const wait of ['button', 'key'] as const) {
    const f = fakeWorkers(), c = fakeClock();
    const s = windowsInputSink({ spawn: f.spawn, ...c });
    await s.key('a', []); f.log.length = 0;
    let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
    const rel = s.releaseAll(); await flushPromises(); // the release is running now
    const k = wait === 'key' ? s.key('b', []) : s.button('left', true);
    c.advance(50);
    // try every microtask around the end of the release
    const moves = (async () => { await rel; for (let i = 0; i < 6; i++) { s.move(1, 0); c.advance(8); await null; } })();
    open(); await moves; await k; await flushPromises();
    assert.deepEqual(f.log.map((l) => l[2]).slice(0, 3), ['release', wait === 'key' ? 'key' : 'btn', 'move'], wait);
    assert.equal(f.raw.map((l) => Number(l.split(' ')[1])).reduce((a, b) => a + b), 6, 'nothing lost');
  }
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
  assert.deepEqual(f.log, [[1, 'restart'], [1, 'call', 'release', undefined], [1, 'fire', 'move', { dx: 4, dy: 4 }]]);
});

test('a key during the restart waits for the release', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.log.length = 0; f.made[0].dead = true;
  await s.key('b', []);
  assert.deepEqual(f.log.map((l) => l[2]), [undefined, 'release', 'key']);
});

// ---- real processes through the fixture ----
const fixture = 'test/fixtures/input-worker.mjs';
function real(timeoutMs = 400, idleMs?: number, clock?: ReturnType<typeof fakeClock>, extra: { firstCallMs?: number; owesRelease?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-in-')), file = join(dir, 'log.jsonl');
  const sink = windowsInputSink({ spawn: () => createWorker(process.execPath, [fixture, file], { timeoutMs }), idleMs, firstCallMs: timeoutMs, ...extra, ...(clock ?? {}) });
  const lines = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { pid: number; raw?: string; msg: Record<string, unknown> }) : []);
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

test('real helper process: moves reach the helper as plain summed lines; idle close then restart keeps the delta', async () => {
  const c = fakeClock();
  const r = real(400, 1000, c);
  r.sink.move(1, 1); r.sink.move(2, 2); r.sink.move(3, 3); c.advance(16);
  await settle();
  c.advance(1000); // idle close
  r.sink.move(5, 6); c.advance(16);
  await settle();
  const l = r.lines();
  assert.deepEqual(l.map((x) => x.msg), [{ op: 'move', dx: 1, dy: 1 }, { op: 'move', dx: 5, dy: 5 }, { op: 'move', dx: 5, dy: 6 }]);
  assert.deepEqual(l.map((x) => x.raw), ['m 1 1', 'm 5 5', 'm 5 6'], 'the exact lines');
  assert.equal(new Set(l.map((x) => x.pid)).size, 2);
  c.advance(1000); r.sink.close(); r.done();
});

test('(a) a button pressed while the helper is found dead: the release goes first, the down follows, and the idle timer does not close the helper with the button down', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  await s.key('a', []); f.log.length = 0; f.made[0].dead = true;
  s.button('left', true);
  await flushPromises();
  assert.deepEqual(f.log.map((l) => l[2]), [undefined, 'release', 'btn']);
  c.advance(5000);
  assert.equal(f.made[0].closed, false, 'held button keeps the helper');
  f.log.length = 0;
  await s.releaseAll();
  assert.deepEqual(f.log, [[1, 'call', 'release', undefined]], 'releaseAll does not return early');
});

test('(b) a helper that dies mid-chord and then sits idle: the next helper still gets a release first, and releaseAll releases', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  await s.key('a', []); f.made[0].dead = true;
  c.advance(1000); // idle() notices the death and drops the helper
  f.log.length = 0;
  await s.releaseAll();
  assert.equal(f.count(), 2);
  assert.deepEqual(f.log.map((l) => l[2]), ['release'], 'the release that starts the new helper is the one releaseAll needs: no second one');
  // and without releaseAll: the first write to the next helper is the release
  const g = fakeWorkers(), c2 = fakeClock();
  const s2 = windowsInputSink({ spawn: g.spawn, idleMs: 1000, ...c2 });
  await s2.key('a', []); g.made[0].dead = true; c2.advance(1000); g.log.length = 0;
  await s2.text('x');
  assert.deepEqual(g.log.map((l) => l[2]), ['release', 'text']);
});

test('(c) a failed release: the queued operations are not written to an unreleased helper; the next attempt releases first', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.made[0].dead = true; f.made[0].failRelease = 1; f.log.length = 0;
  await assert.rejects(s.text('must not be typed'), /try again/);
  s.button('left', true); s.move(1, 1); c.advance(16); await flushPromises();
  assert.ok(!f.log.some((l) => l[2] === 'text'), 'the text was never written');
  // the failed release, then the next attempt (started by the button) releases again, and only after it succeeds are the button and the move written
  assert.deepEqual(f.log, [[1, 'restart'], [1, 'call', 'release', undefined], [1, 'restart'], [1, 'call', 'release', undefined], [1, 'fire', 'btn', { b: 'left', down: true }], [1, 'fire', 'move', { dx: 1, dy: 1 }]]);
  f.log.length = 0;
  await s.text('now');
  assert.deepEqual(f.log, [[1, 'call', 'text', { text: 'now' }]], 'already released: no second release');
  assert.equal(f.count(), 1, 'never a third process behind the gate');
});

test('close() during a pending restart does not respawn a helper', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.made[0].dead = true;
  s.move(1, 1); c.advance(16); // starts the gate
  s.close();
  await flushPromises();
  assert.ok(!f.log.some((l) => l[2] === 'move'), 'the queued move is not written after close');
});

test('the Windows sink started with owesRelease: the first helper gets a release first, then the call; without it nothing is released', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, owesRelease: true, ...c });
  assert.equal(f.count(), 0, 'nothing starts by itself');
  await s.key('a', []);
  assert.deepEqual(f.log, [[1, 'call', 'release', undefined], [1, 'call', 'key', { key: 'a', mods: [] }]]);
  const g = fakeWorkers(), c2 = fakeClock();
  const s2 = windowsInputSink({ spawn: g.spawn, ...c2 });
  await s2.key('a', []);
  assert.deepEqual(g.log.map((l) => l[2]), ['key']);
});

test('I2: a release that times out is not forgotten: the helper is killed and the next releaseAll still releases', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  s.button('left', true); await flushPromises();
  f.made[0].timeoutRelease = 1; f.log.length = 0;
  await assert.rejects(s.releaseAll(), /took too long/);
  assert.equal(f.made[0].closed, true, 'the silent helper is killed');
  c.advance(5000); // idle close with nothing held
  f.log.length = 0;
  await s.releaseAll();
  assert.equal(f.count(), 2, 'a fresh helper');
  assert.ok(f.log.filter((l) => l[0] === 2 && l[2] === 'release').length >= 1, 'and it was released');
});

test('I3: a button pressed while a releaseAll waits for its gate is held again: the idle timer does not close the helper', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, idleMs: 1000, ...c });
  await s.key('a', []); f.made[0].dead = true;
  let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
  const p = s.releaseAll();
  s.button('left', true);
  open(); await p; await flushPromises();
  c.advance(5000);
  assert.equal(f.made[0].closed, false, 'a button is believed held');
});

test('M3: close() during a gated releaseAll does not start another helper or write another release', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.made[0].dead = true;
  let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
  const p = s.releaseAll();
  s.close(); f.log.length = 0;
  open(); await p; await flushPromises();
  assert.equal(f.count(), 1);
  assert.deepEqual(f.log, [], 'nothing written after close');
});

// ---- N1: a slow first start must not lose input ----
function slowFirst() {
  const f = fakeWorkers(), c = fakeClock();
  let open!: () => void;
  const hold = new Promise<void>((r) => { open = r; });
  const spawn = () => { const w = f.spawn(); const call = w.call; w.call = async (op, l, e, t) => { if (op === 'release' && !slowFirst.done) { slowFirst.done = true; await hold; } return call(op, l, e, t); }; return w; };
  return { f, c, spawn, open };
}
slowFirst.done = false;

test('N1: a slow startup release: a key and a button-down pressed meanwhile are both delivered, in order, after exactly one release', async () => {
  slowFirst.done = false;
  const { f, c, spawn, open } = slowFirst();
  const s = windowsInputSink({ spawn, owesRelease: true, ...c });
  const rel = s.releaseAll(); // what opening the Touchpad page sends
  const key = s.key('a', []);
  s.button('left', true);
  await flushPromises();
  assert.deepEqual(f.log.map((l) => l[2]), [], 'nothing written to the helper before it answered the release');
  open();
  await rel; await key; await flushPromises();
  assert.deepEqual(f.log.map((l) => l[2]), ['release', 'key', 'btn']);
  assert.equal(f.log.filter((l) => l[2] === 'release').length, 1);
});

test('N1: two overlapping releaseAll calls (leaving Touchpad for Remote) with input in between: the input is delivered', async () => {
  slowFirst.done = false;
  const { f, c, spawn, open } = slowFirst();
  const s = windowsInputSink({ spawn, owesRelease: true, ...c });
  const r1 = s.releaseAll();
  const r2 = s.releaseAll();
  const key = s.key('b', []);
  s.button('right', true);
  open();
  await Promise.all([r1, r2, key]); await flushPromises();
  const ops = f.log.map((l) => l[2]);
  assert.ok(ops.includes('key') && ops.includes('btn'), `delivered: ${ops}`);
  assert.ok(ops.indexOf('key') > ops.lastIndexOf('release') || ops.filter((o) => o === 'release').length >= 1);
  assert.deepEqual(ops.filter((o) => o !== 'release'), ['key', 'btn']);
});

test('N1: a release that overlaps one already running (not started by this call) still lets waiting writes through', async () => {
  const f = fakeWorkers(), c = fakeClock();
  const s = windowsInputSink({ spawn: f.spawn, ...c });
  await s.key('a', []); f.log.length = 0;
  let open!: () => void; f.made[0].hold = new Promise<void>((r) => { open = r; });
  const r1 = s.releaseAll();
  const key = s.key('c', []);
  const r2 = s.releaseAll();
  open();
  await Promise.all([r1, r2, key]);
  assert.deepEqual(f.log.map((l) => l[2]).filter((o) => o !== 'release'), ['key']);
});

// ---- N2: a helper that needs longer than the worker limit to start ----
test('N2: a helper that needs 6 s to become ready is started once and waited for; the key presses then work', async () => {
  process.env.DASHY_FIXTURE_START_MS = '6000';
  try {
    const r = real(2000, undefined, undefined, { firstCallMs: 15000, owesRelease: true });
    await r.sink.key('a', []);
    await r.sink.key('b', []);
    await r.sink.text('c');
    const l = r.lines();
    assert.equal(l.filter((x) => x.msg.op === 'start').length, 1, 'one helper');
    assert.deepEqual(l.filter((x) => x.msg.op !== 'start').map((x) => x.msg.op), ['release', 'key', 'key', 'text']);
    r.sink.close(); r.done();
  } finally { delete process.env.DASHY_FIXTURE_START_MS; }
});
