import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createPowerWatch } from '../src/powerWatch.ts';
import { POWER_PS1 } from '../src/powerWatchScript.ts';
import type { SpawnFn } from '../src/windowsScreen.ts';

const fixture = fileURLToPath(new URL('./fixtures/power-fixture.mjs', import.meta.url));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
const until = async (ok: () => boolean) => { for (let i = 0; i < 250 && !ok(); i++) await wait(20); assert.ok(ok(), 'in time'); };

function harness(modes: string[]) {
  const seen: { command: string; args: string[]; options: any }[] = [], kids: ChildProcess[] = [], events: string[] = [], logs: string[] = [];
  const timers: { fn: () => void; ms: number; off?: boolean }[] = [];
  let t = 1_000_000;
  const spawn: SpawnFn = (command, args, options) => {
    seen.push({ command, args, options });
    const c = nodeSpawn(process.execPath, [fixture, modes[Math.min(seen.length - 1, modes.length - 1)]], { stdio: options.stdio as any });
    kids.push(c);
    return c;
  };
  const watch = createPowerWatch({
    spawn, onEvent: (e) => events.push(e), now: () => t, log: (m) => logs.push(m),
    setTimer: (fn, ms) => { const x = { fn, ms }; timers.push(x); return x; }, clearTimer: (h) => { (h as { off: boolean }).off = true; },
  });
  return { watch, seen, kids, events, logs, timers, pass: (ms: number) => { t += ms; } };
}

test('one line per event; the battery line is kept, and the script is the only argument', async () => {
  const h = harness(['ok']);
  assert.equal(h.watch.power(), null, 'nothing before it has started');
  h.watch.start();
  h.watch.start(); // twice is once
  await until(() => h.events.length === 3);
  assert.deepEqual(h.events, ['sleep', 'resume', 'shutdown']);
  assert.deepEqual(h.watch.power(), { percent: 80, plugged: true });
  assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].command, 'powershell.exe');
  assert.deepEqual(h.seen[0].args, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', POWER_PS1]);
  assert.deepEqual(h.seen[0].options.stdio, ['pipe', 'pipe', 'ignore']);
  assert.equal(h.seen[0].options.windowsHide, true);
  h.watch.stop();
  await until(() => !alive(h.kids[0]));
});

test('lines arriving in pieces are put together', async () => {
  const h = harness(['split']);
  h.watch.start();
  await until(() => h.watch.power() !== null);
  assert.deepEqual(h.events, ['sleep']);
  assert.deepEqual(h.watch.power(), { percent: 42, plugged: false });
  h.watch.stop();
});

test('garbage is neither an event nor a battery value, and a flood without a line end is dropped', async () => {
  const h = harness(['garbage']);
  h.watch.start();
  await until(() => h.events.length > 0);
  await wait(50);
  assert.deepEqual(h.events, ['resume']);
  assert.equal(h.watch.power(), null);
  h.watch.stop();
});

test('a desktop has no percentage; "unknown" forgets the last value', async () => {
  const k = fake();
  k.watch.start();
  k.say('power 1 -\n');
  assert.deepEqual(k.watch.power(), { percent: null, plugged: true });
  k.say('power 0 0\n');
  assert.deepEqual(k.watch.power(), { percent: 0, plugged: false });
  const h = harness(['lose']);
  h.watch.start();
  await until(() => h.watch.power() !== null);
  await until(() => h.watch.power() === null);
  h.watch.stop();
});

// A process made by hand, for what the timing of a real one would blur.
function fake() {
  const kids: (EventEmitter & { stdin: PassThrough; stdout: PassThrough; killed: boolean; kill(): void })[] = [], events: string[] = [], logs: string[] = [];
  const timers: { fn: () => void; ms: number; off?: boolean }[] = [];
  let t = 1_000_000, throws = false;
  const watch = createPowerWatch({
    spawn: () => {
      if (throws) throw new Error('ENOENT');
      const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), killed: false, kill() { c.killed = true; } });
      kids.push(c);
      return c as unknown as ChildProcess;
    },
    onEvent: (e) => events.push(e), now: () => t, log: (m) => logs.push(m),
    setTimer: (fn, ms) => { const x = { fn, ms }; timers.push(x); return x; }, clearTimer: (h) => { (h as { off: boolean }).off = true; },
  });
  return {
    watch, kids, events, logs, timers,
    say: (s: string) => kids.at(-1)!.stdout.emit('data', Buffer.from(s)),
    die: () => kids.at(-1)!.emit('close', 1),
    pass: (ms: number) => { t += ms; },
    set broken(v: boolean) { throws = v; },
  };
}

test('a battery line older than 3 minutes, or from the future, no longer counts', () => {
  const k = fake();
  k.watch.start();
  k.say('power 0 50\n');
  k.pass(180_000);
  assert.deepEqual(k.watch.power(), { percent: 50, plugged: false });
  k.pass(1);
  assert.equal(k.watch.power(), null);
  k.say('power 0 49\n');
  k.pass(-60_000);
  assert.equal(k.watch.power(), null);
});

test('after a crash: again at 5 s, 30 s, then every 5 minutes, one log line, and no battery value meanwhile', () => {
  const k = fake();
  k.watch.start();
  k.say('power 0 50\n');
  for (let i = 0; i < 5; i++) {
    k.die();
    assert.equal(k.watch.power(), null);
    k.timers.at(-1)!.fn();
  }
  assert.deepEqual(k.timers.map((t) => t.ms), [5000, 30_000, 300_000, 300_000, 300_000]);
  assert.equal(k.kids.length, 6);
  assert.equal(k.logs.length, 1);
});

test('a run of 10 minutes or more starts the delays, and the log, over', () => {
  const k = fake();
  k.watch.start();
  k.die(); k.timers.at(-1)!.fn();
  k.die(); k.timers.at(-1)!.fn();
  k.say('power 1 100\n');
  k.pass(10 * 60_000);
  k.die();
  assert.equal(k.timers.at(-1)!.ms, 5000);
  assert.equal(k.logs.length, 2);
});

test('no PowerShell: spawn throwing, or erroring then closing, is one failure each, and nothing is thrown', () => {
  const k = fake();
  k.broken = true;
  k.watch.start();
  k.timers.at(-1)!.fn();
  assert.deepEqual(k.timers.map((t) => t.ms), [5000, 30_000]);
  k.broken = false;
  k.timers.at(-1)!.fn();
  k.kids[0].emit('error', new Error('ENOENT'));
  k.die();
  assert.equal(k.timers.length, 3);
  k.kids[0].stdin.emit('error', new Error('EPIPE'));
  assert.equal(k.logs.length, 1);
});

test('after "shutdown" the watcher is not started again for 60 s, and nothing is logged', () => {
  const k = fake();
  k.watch.start();
  k.say('shutdown\n');
  k.pass(2000);
  k.die();
  assert.deepEqual([k.timers.map((t) => t.ms), k.logs.length], [[60_000], 0]);
  k.timers[0].fn();
  k.die(); // the next one: nothing to do with the shutdown any more
  assert.equal(k.timers.at(-1)!.ms, 5000);
  const l = fake();
  l.watch.start();
  l.say('shutdown\n'); // cancelled, and much later a crash
  l.pass(61_000);
  l.die();
  assert.equal(l.timers[0].ms, 5000);
});

test('script: Modern Standby is asked for, kept optional, and given back; doubled messages count once', () => {
  assert.match(cs, /static extern IntPtr RegisterSuspendResumeNotification\(IntPtr \w+, int \w+\);/);
  assert.match(cs, /RegisterSuspendResumeNotification\(window\.Handle, 0\)/);
  assert.match(cs, /catch \(EntryPointNotFoundException\)/);
  assert.match(cs, /UnregisterSuspendResumeNotification\(registration\)/);
  assert.ok(cs.indexOf('window.CreateHandle') < cs.indexOf('RegisterSuspendResumeNotification(window.Handle'));
});

test('a listener that throws does not stop the watcher', () => {
  let n = 0;
  const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
  const watch = createPowerWatch({ spawn: () => c as unknown as ChildProcess, onEvent: () => { n++; throw new Error('x'); }, log: () => {} });
  watch.start();
  c.stdout.emit('data', Buffer.from('sleep\nshutdown\n'));
  assert.equal(n, 2);
  watch.stop();
});

test('stop: the process is told and killed, nothing is restarted, and late output is ignored', () => {
  const k = fake();
  k.watch.start();
  k.watch.stop();
  assert.equal(k.kids[0].killed, true);
  assert.equal(k.kids[0].stdin.writableEnded, true);
  k.say('sleep\n');
  k.die();
  assert.deepEqual([k.events.length, k.timers.length, k.logs.length, k.watch.power()], [0, 0, 0, null]);
  const l = fake();
  l.watch.start();
  l.die();
  l.watch.stop();
  assert.equal(l.timers[0].off, true);
  l.timers[0].fn(); // even if it fires anyway
  assert.equal(l.kids.length, 1);
});

test('a real process that dies is replaced, and stop leaves none behind', async () => {
  const h = harness(['dies', 'ok']);
  h.watch.start();
  await until(() => h.timers.length === 1);
  h.timers[0].fn();
  await until(() => h.events.length === 3);
  h.watch.stop();
  await until(() => h.kids.every((c) => !alive(c)));
});

const open = POWER_PS1.indexOf('@"\n'), close = POWER_PS1.indexOf('\n"@');
const cs = POWER_PS1.slice(open + 3, close);

test('script: one C# block closed by "@ at column 0, nothing in it expands, nothing newer than C# 5', () => {
  assert.ok(open > -1 && close > open);
  assert.equal(POWER_PS1.split('@"\n').length, 2);
  assert.equal(POWER_PS1.split('\n"@').length, 2);
  assert.ok(!cs.includes('$') && !cs.includes('`'));
  assert.ok(!/^\s+"@/m.test(POWER_PS1));
  assert.ok(!/nameof\(|\?\.|=>|out var|\$"/.test(cs));
});

test('script: a hidden window of its own takes the messages; shutdown is never refused or held more than 1 s', () => {
  assert.match(cs, /class PowerWatch : NativeWindow/);
  for (const s of ['WM_QUERYENDSESSION = 0x11', 'WM_ENDSESSION = 0x16', 'WM_POWERBROADCAST = 0x218', 'PBT_APMSUSPEND = 0x4', 'PBT_APMRESUMESUSPEND = 0x7', 'PBT_APMPOWERSTATUSCHANGE = 0xA', 'PBT_APMRESUMEAUTOMATIC = 0x12']) assert.ok(cs.includes(s), s);
  assert.match(cs, /CreateHandle\(new CreateParams\(\)\)/);
  assert.match(cs, /Application\.Run\(\)/);
  assert.ok(!/SystemEvents|HWND_MESSAGE|Parent\s*=/.test(cs), 'a message-only window would miss the broadcasts');
  const hold = Number(cs.match(/const int Hold = (\d+);/)![1]);
  assert.ok(hold > 0 && hold <= 1000);
  assert.deepEqual(cs.match(/Thread\.Sleep\([^)]*\)/g), ['Thread.Sleep(Hold)', 'Thread.Sleep(Hold)']); // nothing else waits
  assert.match(cs, /m\.Msg == WM_QUERYENDSESSION\)[\s\S]*?m\.Result = new IntPtr\(1\);/);
  assert.ok(!/m\.Result = IntPtr\.Zero;[^\n]*QUERY/.test(cs));
  assert.match(cs, /SetProcessShutdownParameters\(0x3FF, 0\)/, 'told before the agent is closed');
});

test('script: the four lines, flushed at once, the battery from GetSystemPowerStatus every 60 s, and the end of stdin ends it', () => {
  for (const s of ['Say("sleep")', 'Say("resume")', 'Say("shutdown")', '"power unknown"', 'GetSystemPowerStatus', 'output.Flush()', 'Interval = 60000', 'OpenStandardInput', 'Environment.Exit(0)']) assert.ok(cs.includes(s), s);
  assert.match(POWER_PS1, /Add-Type -TypeDefinition \$source -ReferencedAssemblies System\.Windows\.Forms\n\s*\[PowerWatch\]::Run\(\)/);
});
