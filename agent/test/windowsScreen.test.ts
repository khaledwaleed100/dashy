import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createScreen, CaptureError } from '../src/screen.ts';
import { windowsScreenSource, parseScreens, MAX_OUTPUT_BYTES, CAPTURE_TIMEOUT_MS, type SpawnFn } from '../src/windowsScreen.ts';
import { SCREEN_PS1 } from '../src/screenScript.ts';

const fixture = fileURLToPath(new URL('./fixtures/capture-fixture.mjs', import.meta.url));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function harness(mode: string, o: { timeoutMs?: number; maxBytes?: number; idleMs?: number } = {}) {
  const seen: { command: string; args: string[]; options: any }[] = [], kids: ChildProcess[] = [];
  const spawn: SpawnFn = (command, args, options) => {
    seen.push({ command, args, options });
    const c = nodeSpawn(process.execPath, [fixture, mode], { stdio: options.stdio as any, windowsHide: options.windowsHide });
    kids.push(c);
    return c;
  };
  return { seen, kids, source: windowsScreenSource({ spawn, ...o }) };
}
const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
const untilDead = async (c: ChildProcess) => { for (let i = 0; i < 100 && alive(c); i++) await wait(20); return !alive(c); };
const plain = (e: unknown) => e instanceof CaptureError && !/secret|path\.ps1|wrong/.test(e.message);
const stageOf = async (p: Promise<unknown>) => { try { await p; } catch (e) { return `${(e as CaptureError).stage}/${(e as CaptureError).type}`; } return 'no error'; };

test('defaults: a 9 s kill timer and an 8 MB output cap', () => {
  assert.equal(CAPTURE_TIMEOUT_MS, 9000);
  assert.equal(MAX_OUTPUT_BYTES, 8 * 1024 * 1024);
});

test('list and peek work through the process; the request goes on stdin, never into the command line', async () => {
  const h = harness('ok');
  const list = await h.source.list();
  assert.deepEqual(list, [{ id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true }, { id: 1, name: 'Screen 2', w: 2560, h: 1440, primary: false }], 'bad entries are dropped');
  const shot = await h.source.peek({ screenId: 1, maxSide: 800, quality: 55 });
  assert.equal(shot.w, 800, 'maxSide reached the process through stdin');
  assert.equal(shot.h, 2, 'so did screenId');
  assert.match(shot.jpeg, /^data:image\/jpeg;base64,/);
  assert.equal(h.seen.length, 1, 'one process answers both');
  for (const s of h.seen) {
    assert.equal(s.command, 'powershell.exe');
    assert.deepEqual(s.args.slice(0, 6), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']);
    assert.equal(s.args[6], SCREEN_PS1);
    assert.equal(s.args.length, 7);
    const line = s.args.join(' ');
    for (const secret of ['maxSide', '800', 'screenId', Buffer.from(JSON.stringify({ op: 'peek', screenId: 1, maxSide: 800, quality: 55 })).toString('base64')]) assert.ok(!line.replace(SCREEN_PS1, '').includes(secret), secret);
    assert.equal(s.options.windowsHide, true);
    assert.deepEqual(s.options.stdio, ['pipe', 'pipe', 'ignore'], 'stderr is ignored');
  }
});

test('a bare screen object, a leading BOM and warnings before the JSON line are all fine', async () => {
  assert.deepEqual(await harness('one').source.list(), [{ id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true }]);
  assert.equal((await harness('bom').source.peek({ screenId: 0, maxSide: 500, quality: 50 })).w, 500);
  assert.equal((await harness('noisy').source.peek({ screenId: 0, maxSide: 500, quality: 50 })).w, 500);
});

test('a hang is killed at the timeout: a plain failure, no zombie, and the next call works', async () => {
  const h = harness('hang', { timeoutMs: 250 });
  const t0 = Date.now();
  await assert.rejects(h.source.peek({ screenId: 0, maxSide: 800, quality: 50 }), plain);
  const took = Date.now() - t0;
  assert.ok(took >= 240 && took < 1500, `failed at the limit (${took} ms)`);
  assert.ok(await untilDead(h.kids[0]), 'the process is gone');
  assert.equal(h.kids[0].signalCode, 'SIGKILL');
  const ok = windowsScreenSource({ spawn: (c, a, o) => nodeSpawn(process.execPath, [fixture, 'ok'], { stdio: o.stdio as any }) });
  assert.equal((await ok.list()).length, 2);
});

test('garbage and an exit, ok:false and a bad picture are plain failures, and the next call works', async () => {
  for (const mode of ['garbage', 'exit7', 'okfalse', 'exit1', 'badjpeg']) {
    const h = harness(mode);
    for (let i = 0; i < 2; i++) await assert.rejects(h.source.peek({ screenId: 0, maxSide: 800, quality: 50 }), plain, mode);
    assert.equal(h.seen.length, ['garbage', 'exit7'].includes(mode) ? 2 : 1, `${mode}: started again only if it ended`);
  }
});

test('the process is closed after a quiet while, and the next call starts another', async () => {
  const h = harness('ok', { idleMs: 60 });
  await h.source.list();
  assert.ok(await untilDead(h.kids[0]));
  assert.equal((await h.source.list()).length, 2);
  assert.equal(h.seen.length, 2);
});

test('following the pointer: the ask reaches the process and its place comes back', async () => {
  const h = harness('ok');
  assert.deepEqual((await h.source.peek({ screenId: undefined, maxSide: 800, quality: 50, follow: true, near: 0.8 })).pointer, { x: 80, y: 7 });
  assert.equal((await h.source.peek({ screenId: undefined, maxSide: 800, quality: 50 })).pointer, undefined);
});

test('a process that cannot start (spawn throws, or emits an error) is a plain failure and the source stays usable', async () => {
  let n = 0;
  const source = windowsScreenSource({ spawn: (c, a, o) => { if (n++ === 0) throw new Error('spawn powershell.exe ENOENT C:\\secret'); return nodeSpawn('definitely-not-a-program-xyz', [], { stdio: o.stdio as any }); } });
  await assert.rejects(source.list(), plain);
  await assert.rejects(source.list(), plain);
  const ok = windowsScreenSource({ spawn: (c, a, o) => nodeSpawn(process.execPath, [fixture, 'ok'], { stdio: o.stdio as any }) });
  assert.equal((await ok.list()).length, 2);
});

test('output over the cap is refused at once and the process is killed', async () => {
  const h = harness('big', { maxBytes: 2 * 1024 * 1024, timeoutMs: 8000 });
  const t0 = Date.now();
  await assert.rejects(h.source.peek({ screenId: 0, maxSide: 800, quality: 50 }), plain);
  assert.ok(Date.now() - t0 < 4000, 'did not wait for the process to finish');
  assert.ok(await untilDead(h.kids[0]));
});

test('a second call while one is running is refused cleanly; the first still finishes and the source is free again', async () => {
  const h = harness('slow:250');
  const first = h.source.peek({ screenId: 0, maxSide: 700, quality: 50 });
  await assert.rejects(h.source.peek({ screenId: 0, maxSide: 800, quality: 50 }), plain);
  await assert.rejects(h.source.list(), plain);
  assert.equal((await first).w, 700);
  assert.equal((await h.source.list()).length, 2);
  assert.equal(h.seen.length, 1, 'no second process');
});

test('a killed capture frees the source for the next call at once', async () => {
  let n = 0;
  const kids: ChildProcess[] = [];
  const source = windowsScreenSource({ timeoutMs: 150, spawn: (c, a, o) => { const k = nodeSpawn(process.execPath, [fixture, n++ === 0 ? 'hang' : 'ok'], { stdio: o.stdio as any }); kids.push(k); return k; } });
  await assert.rejects(source.list(), plain);
  assert.equal((await source.list()).length, 2);
  assert.ok(await untilDead(kids[0]));
});

test('parseScreens keeps only well-formed screens', () => {
  assert.deepEqual(parseScreens({ screens: [{ id: 0, name: ' A ', w: 3, h: 4, primary: true }, { id: 1.5, w: 1, h: 1 }, { id: 2, w: 1, h: 1 }, null, 'x'] }),
    [{ id: 0, name: 'A', w: 3, h: 4, primary: true }, { id: 2, name: 'Screen 3', w: 1, h: 1, primary: false }]);
  assert.deepEqual(parseScreens(null), []);
  assert.deepEqual(parseScreens({ screens: 5 }), []);
});

test('every failure names its stage: timeout, spawn, exit-<code>, the process\'s own stage/type, toolarge, busy', async () => {
  const peek = { screenId: 0, maxSide: 800, quality: 50 };
  assert.equal(await stageOf(harness('hang', { timeoutMs: 150 }).source.peek(peek)), 'timeout/-');
  assert.equal(await stageOf(harness('exit7').source.peek(peek)), 'exit-7/-');
  assert.equal(await stageOf(harness('exit1').source.peek(peek)), 'encode/ExternalException');
  assert.equal(await stageOf(harness('okfalse').source.peek(peek)), 'unknown/-');
  assert.equal(await stageOf(harness('garbage').source.peek(peek)), 'exit-0/-');
  assert.equal(await stageOf(harness('big', { maxBytes: 1024 * 1024 }).source.peek(peek)), 'toolarge/-');
  assert.equal(await stageOf(harness('badjpeg').source.peek(peek)), 'badresult/-');
  assert.equal(await stageOf(harness('noscreen').source.peek(peek)), 'noscreen/RuntimeException');
  const throwing = windowsScreenSource({ spawn: () => { throw new Error('ENOENT C:\\secret'); } });
  assert.equal(await stageOf(throwing.peek(peek)), 'spawn/-');
  // words from the process are kept only if they look like plain words
  assert.equal(await stageOf(harness('hostile').source.peek(peek)), 'unknown/-');
});

test('without a screenId the process is asked for the primary screen (the request has no screenId)', async () => {
  const h = harness('ok');
  const shot = await h.source.peek({ screenId: undefined, maxSide: 600, quality: 50 });
  assert.equal(shot.h, 1, 'the fixture saw no screenId');
});

test('hub + real source: one process for all, no list before a picture, "Which screen?" for noscreen, and the phone never sees the stage', async () => {
  const logs: string[] = [];
  const h = harness('ok');
  const hub = createScreen({ source: h.source, log: (m) => logs.push(m) });
  await hub.peek({});
  await hub.peek({ screenId: 1 });
  assert.equal(h.seen.length, 1);
  const miss = harness('noscreen');
  await assert.rejects(createScreen({ source: miss.source, log: (m) => logs.push(m) }).peek({ screenId: 5 }), (e: Error) => e.message === 'Which screen?');
  assert.equal(miss.seen.length, 1);
  const bad = harness('exit1');
  await assert.rejects(createScreen({ source: bad.source, log: (m) => logs.push(m) }).peek({}), (e: Error) => e.message === "Couldn't capture the screen. The laptop may be locked.");
  assert.deepEqual(logs, ['screen.peek failed (encode/ExternalException)']);
});
