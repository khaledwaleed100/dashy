import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installShutdownRelease } from '../src/shutdown.ts';

const fakeProc = () => {
  const e = new EventEmitter(), exits: number[] = [];
  return { e, exits, proc: { on: (ev: string, fn: () => void) => e.on(ev, fn), exit: (c?: number) => { exits.push(c ?? 0); } } };
};

for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK']) {
  test(`${sig}: the input is released first, then the process exits`, async () => {
    const f = fakeProc(), log: string[] = [];
    installShutdownRelease({ release: async () => { await new Promise((r) => setTimeout(r, 20)); log.push('released'); } }, f.proc, 500);
    f.e.emit(sig);
    assert.deepEqual(f.exits, [], 'not before the release finished');
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(log, ['released']);
    assert.deepEqual(f.exits, [0]);
  });
}

test('a release that never answers does not stop the exit for more than the limit; a second signal does not release twice', async () => {
  const f = fakeProc();
  let calls = 0;
  installShutdownRelease({ release: () => { calls++; return new Promise<void>(() => {}); } }, f.proc, 40);
  f.e.emit('SIGINT'); f.e.emit('SIGINT');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(calls, 1);
  assert.deepEqual(f.exits, [0]);
});

test('a failing release still exits', async () => {
  const f = fakeProc();
  installShutdownRelease({ release: async () => { throw new Error('x'); } }, f.proc, 100);
  f.e.emit('SIGHUP');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(f.exits, [0]);
});

test('normal exit: a best-effort release is started', () => {
  const f = fakeProc();
  let calls = 0;
  installShutdownRelease({ release: async () => { calls++; } }, f.proc);
  f.e.emit('exit');
  return Promise.resolve().then(() => assert.equal(calls, 1));
});

test('history is flushed beside the release: both finish before the exit, and one failing loses neither', async () => {
  const f = fakeProc(), log: string[] = [];
  installShutdownRelease({ release: async () => { throw new Error('x'); } }, f.proc, 500,
    [async () => { await new Promise((r) => setTimeout(r, 30)); log.push('flushed'); }]);
  f.e.emit('SIGINT');
  await new Promise((r) => setTimeout(r, 90));
  assert.deepEqual(log, ['flushed']);
  assert.deepEqual(f.exits, [0]);
});

test('a flush that hangs or fails does not delay the release or hold the exit past the limit', async () => {
  for (const flush of [() => new Promise<void>(() => {}), () => { throw new Error('sync'); }]) {
    const f = fakeProc(), log: string[] = [];
    installShutdownRelease({ release: async () => { log.push('released'); } }, f.proc, 40, [flush]);
    f.e.emit('SIGHUP');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(log, ['released']);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(f.exits, [0]);
  }
});
