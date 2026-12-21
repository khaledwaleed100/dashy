import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowsTaskSource } from '../src/windowsTasks.ts';

const rows = [
  { pid: 600, parentPid: 500, name: 'chrome.exe', cpu: 6.25, memRss: 1000 },
  { pid: 700, parentPid: 1, name: 'node.exe', cpu: 0, memRss: 2 },
];
const noFocus = async () => false;

test('maps systeminformation rows to ProcInfo (memRss KiB → bytes, parentPid → ppid)', async () => {
  const s = windowsTaskSource({ processes: async () => rows, focus: noFocus });
  assert.deepEqual(await s.list(), [
    { pid: 600, ppid: 500, name: 'chrome.exe', cpu: 6.25, memBytes: 1_024_000 },
    { pid: 700, ppid: 1, name: 'node.exe', cpu: 0, memBytes: 2048 },
  ]);
  // odd rows (missing numbers) never become NaN on the phone
  const odd = windowsTaskSource({ processes: async () => [{ pid: 9, parentPid: undefined as any, name: 'x', cpu: undefined as any, memRss: undefined as any }], focus: noFocus });
  assert.deepEqual(await odd.list(), [{ pid: 9, ppid: 0, name: 'x', cpu: 0, memBytes: 0 }]);
});

test('kill maps EPERM and EACCES to "refused", ESRCH to "gone", success to "ended"', async () => {
  const err = (code: string) => Object.assign(new Error(code), { code });
  const outcome: Record<number, string | null> = { 1: 'EPERM', 2: 'EACCES', 3: 'ESRCH', 4: null };
  const killed: number[] = [];
  const s = windowsTaskSource({
    processes: async () => [], focus: noFocus,
    kill: (pid) => { killed.push(pid); const c = outcome[pid]; if (c) throw err(c); },
  });
  assert.equal(await s.kill(1), 'refused');
  assert.equal(await s.kill(2), 'refused');
  assert.equal(await s.kill(3), 'gone');
  assert.equal(await s.kill(4), 'ended');
  assert.deepEqual(killed, [1, 2, 3, 4]);
  assert.equal(await s.kill(0), 'gone');
  assert.equal(await s.kill(-5), 'gone');
  assert.equal(await s.kill(2.5), 'gone');
  assert.deepEqual(killed, [1, 2, 3, 4], 'never reached process.kill');
});

test('focus only forwards whole positive pids to the helper; nothing valid means false without asking it', async () => {
  const sent: number[][] = [];
  const s = windowsTaskSource({ processes: async () => [], focus: async (p) => { sent.push(p); return true; } });
  assert.equal(await s.focus([600, 1.5, -3, NaN, '7' as any, 601]), true);
  assert.deepEqual(sent, [[600, 601]]);
  assert.equal(await s.focus([0.5, -1]), false);
  assert.equal(sent.length, 1);
});
