import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createTray } from '../src/tray.ts';
import { TRAY_PS1 } from '../src/trayScript.ts';
import type { SpawnFn } from '../src/windowsScreen.ts';

function harness(broken = false) {
  const seen: { args: string[]; options: any }[] = [], kids: any[] = [], got: string[] = [], logs: string[] = [], timers: (() => void)[] = [];
  const spawnKid: SpawnFn = (_c, args, options) => {
    seen.push({ args, options });
    if (broken) throw new Error('blocked');
    const c: any = new EventEmitter();
    c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.sent = '';
    c.stdin.on('data', (d: Buffer) => { c.sent += d; });
    c.kill = () => { c.killed = true; c.emit('close'); };
    kids.push(c);
    return c;
  };
  const tray = createTray({ spawn: spawnKid, icon: 'C:\\دليل\\Dashy.exe', onCommand: (c) => got.push(c), log: (m) => logs.push(m), setTimer: (fn) => timers.push(fn) });
  return { tray, seen, kids, got, logs, timers, spawnKid };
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
  assert.equal(h.kids[0].sent, 'icon C:\\دليل\\Dashy.exe\nballoon - two lines\n');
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

test('tray: balloon tags, widget events, and split or unknown lines', async () => {
  const h = harness();
  const balloons: string[] = [], widget: unknown[] = [];
  const tray = createTray({ spawn: (c, a, o) => h.spawnKid(c, a, o), icon: 'x', onCommand: (c) => h.got.push(c), onBalloon: (t) => balloons.push(t), onWidget: (e) => widget.push(e) });
  tray.start();
  const c = h.kids[0];
  c.stdout.write('ready\nballoon off'); c.stdout.write('er1\r\nballoon BAD TAG\nwidget-open\nwidget-mo');
  c.stdout.write('ved -1200 40\nwidget-moved 1 x\nwidget-closed\nwidget-else\nballoon ' + 'a'.repeat(33) + '\n');
  await tick();
  assert.deepEqual(balloons, ['offer1']);
  assert.deepEqual(widget, [{ kind: 'open' }, { kind: 'moved', x: -1200, y: 40 }, { kind: 'closed' }]);
  assert.deepEqual(h.got, []);
  tray.balloon('Got it', 'offer1'); tray.balloon('Plain'); tray.balloon('Odd', 'No Good');
  await tick();
  assert.equal(c.sent, 'icon x\nballoon offer1 Got it\nballoon - Plain\nballoon - Odd\n');
});

test('tray: a tagged click still opens the window when nobody asked for tags', async () => {
  const h = harness();
  h.tray.start();
  h.kids[0].stdout.write('ready\nballoon offer1\n');
  await tick();
  assert.deepEqual(h.got, ['open']);
});

test('tray: the widget state is sent again after a restart, with where it was dragged', async () => {
  const h = harness();
  h.tray.widget({ on: true, connected: false }); // before start: kept
  h.tray.start();
  await tick();
  assert.equal(h.kids[0].sent, 'icon C:\\دليل\\Dashy.exe\nwidget alone\nwidget on - -\n');
  h.tray.widget({ on: true, x: 10.4, y: -5, connected: true });
  await tick();
  assert.ok(h.kids[0].sent.endsWith('widget connected\nwidget on 10 -5\n'));
  h.kids[0].stdout.write('widget-moved 300 400\n');
  await tick();
  h.kids[0].emit('close'); h.timers.shift()!(); await tick();
  assert.equal(h.kids[1].sent, 'icon C:\\دليل\\Dashy.exe\nwidget connected\nwidget on 300 400\n');
  h.kids[1].stdout.write('widget-closed\n');
  await tick();
  h.kids[1].emit('close'); h.timers.shift()!(); await tick();
  assert.equal(h.kids[2].sent, 'icon C:\\دليل\\Dashy.exe\nwidget connected\nwidget off\n');
});

test('tray script: the widget, its rules, and a command line Windows accepts', () => {
  const cs = TRAY_PS1.slice(TRAY_PS1.indexOf('@"') + 2, TRAY_PS1.indexOf('\n"@'));
  for (const s of ['"Phone connected"', '"No phone"', '"Open Dashy"', '"Hide this"', 'ShowWithoutActivation', '0x08000000', '0x00000080', '"widget-open"', '"widget-closed"', '"widget-moved "', '"balloon "', 'AppsUseLightTheme', 'UnhandledExceptionMode.CatchException', 'SetProcessDPIAware']) {
    assert.ok(cs.includes(s), s);
  }
  assert.doesNotMatch(cs, /\?\.|nameof\(|\$"|=> /);
  // Windows allows 32,767 characters; quotes and backslashes are escaped on the way
  assert.ok(TRAY_PS1.length + (TRAY_PS1.match(/["\\]/g) ?? []).length < 31_000);
});
