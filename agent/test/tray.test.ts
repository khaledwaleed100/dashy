import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createTray } from '../src/tray.ts';
import { TRAY_PS1 } from '../src/trayScript.ts';
import type { SpawnFn } from '../src/windowsScreen.ts';

function harness(broken = false) {
  const seen: { args: string[]; options: any }[] = [], kids: any[] = [], got: string[] = [], logs: string[] = [], timers: (() => void)[] = [];
  const spawn: SpawnFn = (_c, args, options) => {
    seen.push({ args, options });
    if (broken) throw new Error('blocked');
    const c: any = new EventEmitter();
    c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.sent = '';
    c.stdin.on('data', (d: Buffer) => { c.sent += d; });
    c.kill = () => { c.killed = true; c.emit('close'); };
    kids.push(c);
    return c;
  };
  const tray = createTray({ spawn, icon: 'C:\\دليل\\Dashy.exe', onCommand: (c) => got.push(c), log: (m) => logs.push(m), setTimer: (fn) => timers.push(fn) });
  return { tray, seen, kids, got, logs, timers };
}
const tick = () => new Promise((r) => setImmediate(r));

test('tray: commands from the helper, balloons to it, nothing of ours on the command line', async () => {
  const h = harness();
  h.tray.start(); h.tray.start();
  assert.equal(h.seen.length, 1);
  assert.deepEqual(h.seen[0].args, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', TRAY_PS1]);
  assert.equal(h.seen[0].options.windowsHide, true);
  assert.equal(h.tray.balloon('Hi'), false, 'not there yet');
  h.kids[0].stdout.write('ready\r\nop'); h.kids[0].stdout.write('en\npair\nnonsense\nquit\n');
  await tick();
  assert.deepEqual(h.got, ['open', 'pair', 'quit']);
  assert.equal(h.tray.balloon('two\nlines'), true);
  await tick();
  assert.equal(h.kids[0].sent, 'icon C:\\دليل\\Dashy.exe\nballoon two lines\n');
});

test('tray: restarted at most 3 times, and said once', () => {
  const h = harness();
  h.tray.start();
  for (let i = 0; i < 6; i++) { h.kids.at(-1).emit('close'); h.timers.shift()?.(); }
  assert.equal(h.seen.length, 4);
  assert.equal(h.logs.length, 2);
  const b = harness(true);
  b.tray.start();
  for (let i = 0; i < 6; i++) b.timers.shift()?.();
  assert.equal(b.seen.length, 4);
});

test('tray: stop closes stdin so the icon is taken away, and does not restart', async () => {
  const h = harness();
  h.tray.start();
  const c = h.kids[0];
  c.stdin.on('finish', () => c.emit('close'));
  await h.tray.stop();
  assert.ok(c.stdin.writableEnded);
  assert.equal(c.killed, undefined);
  assert.equal(h.timers.length, 1, 'only the kill-if-stuck timer');
});

test('tray script: C# 5 safe, left click and menu, ends with stdin', () => {
  const cs = TRAY_PS1.slice(TRAY_PS1.indexOf('@"') + 2, TRAY_PS1.indexOf('\n"@'));
  assert.doesNotMatch(cs, /[$`]/);
  for (const s of ['NotifyIcon', '"Open"', '"Pair a phone"', '"Quit"', 'MouseButtons.Left', 'ShowBalloonTip', 'OpenStandardInput', 'Visible = false']) assert.ok(cs.includes(s), s);
});
