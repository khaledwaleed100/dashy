import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreen, fakeScreenSource, CaptureError, MAX_IMAGE_CHARS, type ScreenSource } from '../src/screen.ts';

const SHOT = 'data:image/jpeg;base64,/9j/AAAA';
const comment = (dataUrl: string) => {
  const b = Buffer.from(dataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
  assert.deepEqual([b[0], b[1]], [0xff, 0xd8], 'starts with SOI');
  assert.deepEqual([b[2], b[3]], [0xff, 0xfe], 'then a COM segment');
  const len = b.readUInt16BE(4);
  return b.subarray(6, 4 + len).toString('latin1');
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function spySource(o: { peek?: (a: any) => Promise<any>; list?: () => Promise<any> } = {}) {
  const calls: { peek: any[]; list: number } = { peek: [], list: 0 };
  const source: ScreenSource = {
    async list() { calls.list++; return o.list ? o.list() : [{ id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true }, { id: 1, name: 'Screen 2', w: 2560, h: 1440, primary: false }]; },
    async peek(a) { calls.peek.push(a); return o.peek ? o.peek(a) : { jpeg: SHOT, w: 1400, h: 788 }; },
  };
  return { source, calls };
}

test('peek clamps maxSide to 400-2000 (default 1400) and quality to 40-90 (default 70) after rounding', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source });
  const cases: [any, any, number, number][] = [
    [undefined, undefined, 1400, 70], [100, 10, 400, 40], [5000, 100, 2000, 90], [1000.6, 55.5, 1001, 56],
    ['big', 'high', 1400, 70], [NaN, Infinity, 1400, 70], [null, {}, 1400, 70], [-5, -5, 400, 40],
  ];
  for (const [maxSide, quality, m, q] of cases) {
    calls.peek.length = 0;
    await hub.peek({ maxSide, quality });
    assert.deepEqual([calls.peek[0].maxSide, calls.peek[0].quality], [m, q], JSON.stringify([maxSide, quality]));
  }
});

test('peek without a screenId asks the source for the primary screen: no list first, exactly one source call', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source, now: () => 1234 });
  assert.deepEqual(await hub.peek({}), { jpeg: SHOT, w: 1400, h: 788, at: 1234 });
  assert.equal(calls.peek.length, 1);
  assert.equal(calls.peek[0].screenId, undefined);
  assert.equal(calls.list, 0);
});

test('a screenId goes straight to the source (no list first); only non-integers are refused up front with "Which screen?"', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source });
  for (const screenId of [-1, 1.5, '0', NaN, Infinity, null, {}, [], true]) {
    await assert.rejects(hub.peek({ screenId }), (e: Error) => e.message === 'Which screen?', JSON.stringify(screenId));
  }
  assert.equal(calls.peek.length, 0, 'nothing was captured');
  await hub.peek({ screenId: 1 });
  await hub.peek({ screenId: 7 });
  assert.deepEqual(calls.peek.map((c) => c.screenId), [1, 7]);
  assert.equal(calls.list, 0);
});

test('a screen that does not exist (stage noscreen) is "Which screen?", is not logged as a failure, and drops the list cache', async () => {
  const logs: string[] = [];
  const { source, calls } = spySource({ peek: async (a) => { if (a.screenId === 9) throw new CaptureError('noscreen', 'RuntimeException'); return { jpeg: SHOT, w: 1, h: 1 }; } });
  const hub = createScreen({ source, log: (m) => logs.push(m) });
  await hub.list();
  await hub.list();
  assert.equal(calls.list, 1, 'cached');
  await assert.rejects(hub.peek({ screenId: 9 }), (e: Error) => e.message === 'Which screen?');
  assert.deepEqual(logs, []);
  await hub.list();
  assert.equal(calls.list, 2, 'listed again after the unknown id');
});

test('a failure becomes one plain message for the phone; the stage and exception type go only to the agent log', async () => {
  const msg = "Couldn't capture the screen. The laptop may be locked.";
  const raw = new Error('Exception calling "CopyFromScreen" C:\\Users\\bob\\AppData\\x.ps1 line 42');
  const logs: string[] = [];
  const hub = (o: any) => createScreen({ source: spySource(o).source, log: (m) => logs.push(m) });
  const seen = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return 'no error'; };
  assert.equal(await seen(hub({ peek: async () => { throw new CaptureError('capture', 'ExternalException'); } }).peek({})), msg);
  assert.equal(await seen(hub({ peek: async () => { throw new CaptureError('exit-3'); } }).peek({})), msg);
  assert.equal(await seen(hub({ peek: async () => { throw raw; } }).peek({})), msg, 'a plain Error too');
  assert.equal(await seen(hub({ list: async () => { throw new CaptureError('list', 'ArgumentException'); } }).list()), msg);
  assert.deepEqual(logs.map((l) => l.replace(/^\[[^\]]*\] /, '')), [
    'screen.peek failed (capture/ExternalException)', 'screen.peek failed (exit-3/-)', 'screen.peek failed (unknown/Error)', 'screen.list failed (list/ArgumentException)',
  ]);
  for (const l of logs) assert.ok(!/bob|AppData|CopyFromScreen|\.ps1/.test(l), 'no message text or paths in the log');
});

test('a result that is not a JPEG data URL (or has no real size) is a failure', async () => {
  const msg = "Couldn't capture the screen. The laptop may be locked.";
  for (const bad of [
    { jpeg: 'data:image/png;base64,AAAA', w: 10, h: 10 }, { jpeg: 'hello', w: 10, h: 10 }, { jpeg: 42, w: 10, h: 10 },
    { jpeg: 'data:image/jpeg;base64,', w: 10, h: 10 }, { jpeg: 'data:image/jpeg;base64,@@@@', w: 10, h: 10 },
    { jpeg: SHOT, w: 0, h: 10 }, { jpeg: SHOT, w: 10, h: 1.5 }, { jpeg: SHOT, w: '10', h: 10 }, null, undefined,
    { jpeg: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_CHARS), w: 10, h: 10 },
  ]) {
    const hub = createScreen({ source: spySource({ peek: async () => bad }).source, log: () => {} });
    await assert.rejects(hub.peek({}), (e: Error) => e.message === msg, JSON.stringify(bad)?.slice(0, 80));
  }
});

test('concurrent identical peeks share one capture; a different one waits its turn (the source never sees two at once)', async () => {
  let active = 0, maxActive = 0, release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { source, calls } = spySource({ peek: async () => { active++; maxActive = Math.max(maxActive, active); await gate; active--; return { jpeg: SHOT, w: 10, h: 10 }; } });
  const hub = createScreen({ source });
  const a = hub.peek({}), b = hub.peek({}), c = hub.peek({ screenId: 1 }), d = hub.peek({ screenId: 1 });
  await wait(20);
  assert.equal(calls.peek.length, 1, 'only the first capture started');
  release();
  const [ra, rb, rc, rd] = await Promise.all([a, b, c, d]);
  assert.equal(ra, rb);
  assert.equal(rc, rd);
  assert.equal(calls.peek.length, 2, 'one for screen 0, one for screen 1');
  assert.equal(maxActive, 1);
  // a finished capture is not reused
  await hub.peek({});
  assert.equal(calls.peek.length, 3);
});

test('list is cached for 5 s, failures are not cached, and concurrent lists share one scan', async () => {
  let t = 1000, fail = true;
  const { source, calls } = spySource({ list: async () => { if (fail) throw new Error('x'); return [{ id: 0, name: 'Screen 1', w: 1, h: 1, primary: true }]; } });
  const hub = createScreen({ source, now: () => t });
  await assert.rejects(hub.list());
  fail = false;
  const [x, y] = await Promise.all([hub.list(), hub.list()]);
  assert.equal(x, y);
  assert.equal(calls.list, 2, 'the failure, then one shared scan');
  t += 4999; await hub.list(); assert.equal(calls.list, 2, 'cached');
  t += 2; await hub.list(); assert.equal(calls.list, 3, 'expired after 5 s');
});

test('a source that never answers times out (stage timeout), and the queue recovers for the next call', async () => {
  const logs: string[] = [];
  let n = 0;
  const { source } = spySource({ peek: (a) => (n++ === 0 ? new Promise(() => {}) : Promise.resolve({ jpeg: SHOT, w: 3, h: 3 })) });
  const hub = createScreen({ source, timeoutMs: 80, log: (m) => logs.push(m) });
  const t0 = Date.now();
  const first = hub.peek({});
  const second = hub.peek({ screenId: 1 }); // queued behind the stuck one
  await assert.rejects(first, (e: Error) => e.message === "Couldn't capture the screen. The laptop may be locked.");
  assert.ok(Date.now() - t0 < 1000);
  assert.equal((await second).w, 3);
  assert.match(logs[0], /screen\.peek failed \(timeout\/-\)/);
});

test('the fake source has two screens and a tiny valid JPEG that records the requested size', async () => {
  const s = fakeScreenSource();
  const list = await s.list();
  assert.equal(list.length, 2);
  assert.equal(list.filter((x) => x.primary).length, 1);
  const shot = await s.peek({ screenId: 1, maxSide: 800, quality: 55 });
  assert.match(shot.jpeg, /^data:image\/jpeg;base64,/);
  assert.match(comment(shot.jpeg), /screenId=1 maxSide=800 quality=55/);
  assert.equal(Math.max(shot.w, shot.h), 800, 'scaled down to maxSide');
  const small = await s.peek({ screenId: 0, maxSide: 2000, quality: 70 });
  assert.equal(Math.max(small.w, small.h), list[0].w, 'never upscaled');
  const hub = createScreen({ source: s });
  assert.equal((await hub.peek({ screenId: 1 })).w > 0, true);
  await assert.rejects(hub.peek({ screenId: 2 }), (e: Error) => e.message === 'Which screen?', 'the fake reports noscreen like the real one');
  assert.equal(Math.max((await hub.peek({})).w, 0), 1400, 'omitted = primary (1920 wide, scaled)');
});

test('the default log is console.warn with a time, like the rest of the agent', async () => {
  const warned: string[] = [];
  const orig = console.warn; console.warn = (m: string) => { warned.push(m); };
  try { await createScreen({ source: spySource({ peek: async () => { throw new CaptureError('encode', 'ExternalException'); } }).source }).peek({}).catch(() => {}); } finally { console.warn = orig; }
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^\[.+\] screen\.peek failed \(encode\/ExternalException\)$/);
});

test('failure warnings are limited to one line per what/stage/type per 60 s, with the held-back count on the next line', async () => {
  let t = 0;
  const logs: string[] = [];
  const hub = createScreen({ source: spySource({ peek: async (a) => { throw new CaptureError(a.screenId === 1 ? 'encode' : 'capture', 'Win32Exception'); } }).source, now: () => t, log: (m) => logs.push(m) });
  const peek = (screenId?: number) => hub.peek({ screenId }).catch(() => {});
  for (let i = 0; i < 30; i++) { await peek(); t += 2000; } // a Live refresh failing every 2 s for a minute
  assert.equal(logs[0], 'screen.peek failed (capture/Win32Exception)');
  assert.equal(logs.length, 1, 'the first minute: one line (t = 0..58 s)');
  t = 60_000; await peek();
  assert.equal(logs.length, 2);
  assert.equal(logs[1], 'screen.peek failed (capture/Win32Exception) (and 29 more)');
  await peek(1); // a different stage is its own key
  assert.equal(logs[2], 'screen.peek failed (encode/Win32Exception)');
  for (let i = 0; i < 1800; i++) { t += 2000; await peek(); }
  assert.ok(logs.length < 100, `an hour of failures logs about 60 lines (${logs.length})`);
});

test('follow: the shape is kept within reason, only true counts, and the pointer is passed on', async () => {
  const { source, calls } = spySource({ peek: async () => ({ jpeg: SHOT, w: 10, h: 10, pointer: { x: 3, y: 4 } }) });
  const hub = createScreen({ source });
  assert.deepEqual((await hub.peek({ follow: true, near: 0.8 })).pointer, { x: 3, y: 4 });
  await hub.peek({ follow: true, near: 99 });
  await hub.peek({ follow: true, near: 'x' });
  await hub.peek({ follow: 'yes', near: 1 });
  assert.deepEqual(calls.peek.map((c) => [c.follow, c.near]), [[true, 0.8], [true, 3], [true, undefined], [undefined, undefined]]);
});
