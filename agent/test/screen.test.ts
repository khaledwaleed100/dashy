import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreen, fakeScreenSource, type ScreenSource } from '../src/screen.ts';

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

test('peek defaults to the primary screen and returns the picture with its size and time', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source, now: () => 1234 });
  assert.deepEqual(await hub.peek({}), { jpeg: SHOT, w: 1400, h: 788, at: 1234 });
  assert.equal(calls.peek[0].screenId, 0);
  const second = spySource({ list: async () => [{ id: 0, name: 'Screen 1', w: 1, h: 1, primary: false }, { id: 1, name: 'Screen 2', w: 1, h: 1, primary: true }] });
  await createScreen({ source: second.source }).peek({});
  assert.equal(second.calls.peek[0].screenId, 1, 'the primary one, not the first');
});

test('screenId must be a non-negative integer that list() has, else "Which screen?"', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source });
  for (const screenId of [-1, 1.5, '0', NaN, Infinity, 2, 99, null, {}, [], true]) {
    await assert.rejects(hub.peek({ screenId }), (e: Error) => e.message === 'Which screen?', JSON.stringify(screenId));
  }
  assert.equal(calls.peek.length, 0, 'nothing was captured');
  await hub.peek({ screenId: 1 });
  assert.equal(calls.peek[0].screenId, 1);
});

test('a failure from the source becomes one plain message; the raw text never reaches the phone', async () => {
  const msg = "Couldn't capture the screen. The laptop may be locked.";
  const raw = new Error('Exception calling "CopyFromScreen" C:\\Users\\bob\\AppData\\x.ps1 line 42');
  const peekFail = createScreen({ source: spySource({ peek: async () => { throw raw; } }).source });
  await assert.rejects(peekFail.peek({}), (e: Error) => e.message === msg);
  const listFail = createScreen({ source: spySource({ list: async () => { throw raw; } }).source });
  await assert.rejects(listFail.peek({}), (e: Error) => e.message === msg);
  await assert.rejects(listFail.list(), (e: Error) => e.message === msg);
});

test('a result that is not a JPEG data URL (or has no real size) is a failure', async () => {
  const msg = "Couldn't capture the screen. The laptop may be locked.";
  for (const bad of [
    { jpeg: 'data:image/png;base64,AAAA', w: 10, h: 10 }, { jpeg: 'hello', w: 10, h: 10 }, { jpeg: 42, w: 10, h: 10 },
    { jpeg: 'data:image/jpeg;base64,', w: 10, h: 10 }, { jpeg: 'data:image/jpeg;base64,@@@@', w: 10, h: 10 },
    { jpeg: SHOT, w: 0, h: 10 }, { jpeg: SHOT, w: 10, h: 1.5 }, { jpeg: SHOT, w: '10', h: 10 }, null, undefined,
  ]) {
    const hub = createScreen({ source: spySource({ peek: async () => bad }).source });
    await assert.rejects(hub.peek({}), (e: Error) => e.message === msg, JSON.stringify(bad));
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

test('a peek during a slow capture still validates against the cached list without a second scan', async () => {
  const { source, calls } = spySource();
  const hub = createScreen({ source });
  await hub.list();
  await hub.peek({ screenId: 1 });
  assert.equal(calls.list, 1);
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
});
