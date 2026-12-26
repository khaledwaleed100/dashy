import { test } from 'node:test';
import { keys } from './client.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createXfer, createToPhone, memoryFileStore, fileSource, XFER_MSG, MSG, type OutSource, type Xfer } from '../src/xfer.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import type { ServerMsg } from '../src/protocol.ts';

const b64 = (s: string | Uint8Array) => Buffer.from(s).toString('base64');
const rejects = (p: Promise<unknown>, m: string) => assert.rejects(p, (e: Error) => e.message === m);
const oid = (n: number) => n.toString(16).padStart(24, '0');
const MIB = 1 << 20, MARGIN = 268_435_456;

function setup(o: { free?: number; storeTimeoutMs?: number } = {}) {
  let t = 1_000_000, free = o.free ?? 1e15;
  const store = memoryFileStore();
  const pushed: { device: string; m: any }[] = [], announced: any[] = [], saved: unknown[] = [];
  const x = createXfer({ store, room: async () => ({ drive: 'C:', folder: 'Downloads\\Dashy', free }), push: (device, m) => pushed.push({ device, m }), announce: (m) => announced.push(m), now: () => t, storeTimeoutMs: o.storeTimeoutMs });
  x.onSaved((e) => saved.push(e));
  const call = (cmd: string, args: any, device = 'd1') => x.handle(device, 'Phone', cmd, args) as Promise<any>;
  const offer = (id: string, sizes: number[], device = 'd1') => call('xfer.offer', { offerId: id, files: sizes.map((size, i) => ({ name: `f${i}.bin`, size })) }, device);
  const accepted = async (id: string, sizes: number[], device = 'd1') => { await offer(id, sizes, device); await x.answer(id, true); };
  const chunk = (id: string, file: number, offset: number, data: string | Uint8Array, device = 'd1') => call('xfer.chunk', { offerId: id, file, offset, data: b64(data) }, device);
  return { x, store, call, offer, accepted, chunk, pushed, announced, saved, tick: (ms: number) => { t += ms; }, setFree: (n: number) => { free = n; } };
}
const item = (x: Xfer, id: string) => x.list().find((t) => t.id === id)!;
const src = (name: string, body: string): OutSource => { const b = Buffer.from(body); return { name, size: b.length, read: async (o, l) => b.subarray(o, o + l), close: async () => {} }; };

test('offer is saved only after yes', async () => {
  const s = setup();
  assert.equal((await s.offer(oid(1), [5])).state, 'asking');
  await s.x.answer(oid(1), true);
  await s.chunk(oid(1), 0, 0, 'hello');
  assert.deepEqual(await s.call('xfer.end', { offerId: oid(1), file: 0 }), { name: 'f0.bin' });
  assert.equal(Buffer.from(s.store.files.get('f0.bin')!).toString(), 'hello');
  assert.equal(item(s.x, oid(1)).state, 'done');
  assert.deepEqual(s.saved, [{ names: ['f0.bin'], phone: 'Phone' }]);
  assert.deepEqual(s.pushed.map((p) => p.m.state), ['running', 'done']);
});

test('nothing touches the disk before yes', async () => {
  const s = setup();
  await s.offer(oid(1), [5]);
  await s.call('xfer.state', { offerId: oid(1) });
  await rejects(s.chunk(oid(1), 0, 0, 'hello'), XFER_MSG.notYet);
  assert.deepEqual(s.store.log, []);
  assert.equal(s.store.parts.size, 0);
});

test('chunk before yes is refused', async () => {
  const s = setup();
  await s.offer(oid(1), [5]);
  await rejects(s.chunk(oid(1), 0, 0, 'a'), XFER_MSG.notYet);
  await rejects(s.call('xfer.end', { offerId: oid(1), file: 0 }), XFER_MSG.notYet);
});

test('bad offers are refused', async () => {
  const s = setup();
  const f = (files: unknown, offerId: unknown = oid(1)) => s.call('xfer.offer', { offerId, files });
  for (const bad of ['x', oid(1).toUpperCase() + 'A', '', 5, null]) await rejects(f([{ name: 'a', size: 1 }], bad), XFER_MSG.unknown);
  for (const bad of [[], null, 'a', Array.from({ length: 101 }, () => ({ name: 'a', size: 1 })), [null], [{ name: 'a', size: -1 }], [{ name: 'a', size: 1.5 }], [{ name: 'a', size: '1' }], [{ name: 'a', size: 2 ** 53 }],
    [{ name: 'a', size: Number.MAX_SAFE_INTEGER }, { name: 'b', size: 1 }]]) await rejects(f(bad), XFER_MSG.list);
  for (const bad of [5, undefined, 'x'.repeat(5000)]) await rejects(f([{ name: bad, size: 1 }]), XFER_MSG.name);
  assert.equal(s.x.list().length, 0);
  await f([{ name: '..\\x\u202e.exe', size: 1 }, { name: 'con', size: 0 }]);
  assert.deepEqual(item(s.x, oid(1)).files.map((y) => y.name), ['x_.exe', '_con']);
});

test('no answer in 120 s expires and says so', async () => {
  const s = setup();
  await s.offer(oid(1), [5]);
  s.tick(119_000); s.x.expire();
  assert.equal(item(s.x, oid(1)).state, 'asking');
  assert.equal(item(s.x, oid(1)).secondsLeft, 1);
  s.tick(1000); s.x.expire();
  assert.equal(item(s.x, oid(1)).state, 'expired');
  assert.deepEqual(s.pushed.at(-1), { device: 'd1', m: { type: 'xfer', offerId: oid(1), state: 'expired' } });
  assert.equal((await s.call('xfer.state', { offerId: oid(1) })).state, 'expired');
  s.tick(600_001); s.x.expire();
  assert.equal(await s.call('xfer.state', { offerId: oid(1) }), null);
});

test('same offer twice is one offer', async () => {
  const s = setup();
  const [a, b] = await Promise.all([s.offer(oid(1), [5]), s.offer(oid(1), [5])]);
  assert.deepEqual(a, b);
  assert.equal(s.x.list().length, 1);
  await s.x.answer(oid(1), true);
  assert.equal((await s.offer(oid(1), [5])).state, 'running');
});

test('another device cannot see, feed or cancel it', async () => {
  const s = setup();
  await s.accepted(oid(1), [5]);
  assert.equal(await s.call('xfer.state', { offerId: oid(1) }, 'd2'), null);
  await rejects(s.offer(oid(1), [5], 'd2'), XFER_MSG.unknown);
  await rejects(s.chunk(oid(1), 0, 0, 'a', 'd2'), XFER_MSG.unknown);
  await rejects(s.call('xfer.end', { offerId: oid(1), file: 0 }, 'd2'), XFER_MSG.unknown);
  assert.deepEqual(await s.call('xfer.cancel', { offerId: oid(1) }, 'd2'), {});
  assert.equal(item(s.x, oid(1)).state, 'running');
});

test('wrong offset, file number, length, base64 refused', async () => {
  const s = setup();
  await s.accepted(oid(1), [MIB, 4]);
  for (const off of [1, -1, 0.5, '0', null]) await rejects(s.call('xfer.chunk', { offerId: oid(1), file: 0, offset: off, data: b64('a') }), XFER_MSG.order);
  for (const file of [-1, 2, 0.5, '0', null, 1e9]) await rejects(s.call('xfer.chunk', { offerId: oid(1), file, offset: 0, data: b64('a') }), XFER_MSG.part);
  await rejects(s.chunk(oid(1), 1, 0, 'a'), XFER_MSG.order); // the first one isn't finished
  for (const data of ['', '!!!!', 'abc', 'a===', 5, undefined, b64(new Uint8Array(262_145))]) await rejects(s.call('xfer.chunk', { offerId: oid(1), file: 0, offset: 0, data }), XFER_MSG.part);
  assert.equal(s.store.parts.size, 0);
  assert.deepEqual(await s.chunk(oid(1), 0, 0, new Uint8Array(262_144)), { received: 262_144 });
});

test('more bytes than promised refused', async () => {
  const s = setup();
  await s.accepted(oid(1), [3]);
  await rejects(s.chunk(oid(1), 0, 0, 'abcd'), XFER_MSG.part);
  await s.chunk(oid(1), 0, 0, 'ab');
  await rejects(s.call('xfer.end', { offerId: oid(1), file: 0 }), XFER_MSG.order);
  await rejects(s.chunk(oid(1), 0, 2, 'cd'), XFER_MSG.part);
  assert.deepEqual(await s.chunk(oid(1), 0, 2, 'c'), { received: 3 });
});

test('end repeated gives the same name; end lost, then state, tells the final name', async () => {
  const s = setup();
  s.store.files.set('f0.bin', new Uint8Array([1]));
  await s.accepted(oid(1), [1, 1]);
  await s.chunk(oid(1), 0, 0, 'a');
  const [a, b] = await Promise.all([s.call('xfer.end', { offerId: oid(1), file: 0 }), s.call('xfer.end', { offerId: oid(1), file: 0 })]);
  assert.deepEqual([a, b], [{ name: 'f0 (2).bin' }, { name: 'f0 (2).bin' }]);
  assert.deepEqual(await s.call('xfer.state', { offerId: oid(1) }), { state: 'running', files: [{ received: 1, name: 'f0 (2).bin' }, { received: 0 }] });
  await s.chunk(oid(1), 1, 0, 'b');
  await s.call('xfer.end', { offerId: oid(1), file: 1 });
  assert.deepEqual(await s.call('xfer.end', { offerId: oid(1), file: 1 }), { name: 'f1.bin' });
  assert.equal(s.saved.length, 1);
});

test('empty file is saved', async () => {
  const s = setup();
  await s.accepted(oid(1), [0]);
  assert.deepEqual(await s.call('xfer.end', { offerId: oid(1), file: 0 }), { name: 'f0.bin' });
  assert.equal(s.store.files.get('f0.bin')!.length, 0);
  assert.equal(item(s.x, oid(1)).state, 'done');
});

test('a name that appears before the rename moves on to the next one', async () => {
  const s = setup();
  const real = s.store.finalize;
  let first = true;
  s.store.finalize = async (h, n) => { if (first) { first = false; s.store.files.set(n, new Uint8Array([9])); } return real(h, n); };
  await s.accepted(oid(1), [1]);
  await s.chunk(oid(1), 0, 0, 'z');
  assert.deepEqual(await s.call('xfer.end', { offerId: oid(1), file: 0 }), { name: 'f0 (2).bin' });
});

test('cancel by either side deletes the part, also in the middle of a write', async () => {
  for (const side of ['phone', 'laptop']) {
    const s = setup();
    await s.accepted(oid(1), [8]);
    await s.chunk(oid(1), 0, 0, 'ab');
    const real = s.store.append;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    s.store.append = async (h, b) => { await gate; await real(h, b).catch(() => {}); };
    const p = s.chunk(oid(1), 0, 2, 'cd');
    const c = side === 'phone' ? s.call('xfer.cancel', { offerId: oid(1) }) : s.x.cancel(oid(1));
    release();
    await rejects(p, XFER_MSG.unknown);
    await c;
    assert.equal(s.store.parts.size, 0);
    assert.equal(item(s.x, oid(1)).state, 'cancelled');
  }
});

test('files already saved stay after a cancel', async () => {
  const s = setup();
  await s.accepted(oid(1), [1, 4]);
  await s.chunk(oid(1), 0, 0, 'a');
  await s.call('xfer.end', { offerId: oid(1), file: 0 });
  await s.chunk(oid(1), 1, 0, 'bb');
  await s.x.cancel(oid(1));
  assert.deepEqual([...s.store.files.keys()], ['f0.bin']);
  assert.equal(s.store.parts.size, 0);
  assert.deepEqual(await s.call('xfer.end', { offerId: oid(1), file: 0 }), { name: 'f0.bin' });
});

test('room: not enough at offer, at yes, and in the middle', async () => {
  const s = setup({ free: MARGIN + 99 });
  await rejects(s.offer(oid(1), [100]), XFER_MSG.room);
  assert.equal(s.x.list().length, 0);
  await s.offer(oid(1), [99]);
  s.setFree(MARGIN);
  await rejects(s.x.answer(oid(1), true), XFER_MSG.room);
  assert.equal(item(s.x, oid(1)).state, 'failed');
  assert.equal(item(s.x, oid(1)).error, XFER_MSG.room);

  s.setFree(1e12);
  const size = 70 * MIB;
  await s.accepted(oid(2), [size]);
  const buf = new Uint8Array(262_144);
  let off = 0;
  for (; off < 63 * MIB; off += buf.length) await s.chunk(oid(2), 0, off, buf);
  s.setFree(1000);
  await assert.rejects(async () => { for (; off < size; off += buf.length) await s.chunk(oid(2), 0, off, buf); }, (e: Error) => e.message === XFER_MSG.room);
  assert.equal(off, 64 * MIB - buf.length);
  assert.equal(item(s.x, oid(2)).state, 'failed');
  assert.equal(s.store.parts.size, 0);
});

test('two accepted offers cannot both count the same free space', async () => {
  const s = setup({ free: MARGIN + 150 });
  await s.offer(oid(1), [100]);
  await s.offer(oid(2), [100], 'd2');
  const r = await Promise.allSettled([s.x.answer(oid(1), true), s.x.answer(oid(2), true)]);
  assert.deepEqual(r.map((y) => y.status), ['fulfilled', 'rejected']);
});

test('idle 10 minutes fails and cleans', async () => {
  const s = setup();
  await s.accepted(oid(1), [8]);
  await s.chunk(oid(1), 0, 0, 'ab');
  s.tick(599_000); s.x.expire();
  assert.equal(item(s.x, oid(1)).state, 'running');
  s.tick(1000); s.x.expire();
  await s.call('xfer.state', { offerId: oid(1) });
  assert.deepEqual([item(s.x, oid(1)).state, item(s.x, oid(1)).error], ['failed', XFER_MSG.lost]);
  assert.equal(s.store.parts.size, 0);
});

test('a store call that never settles answers with the save message', async () => {
  const s = setup({ storeTimeoutMs: 30 });
  await s.accepted(oid(1), [8]);
  s.store.createPart = () => new Promise(() => {});
  await rejects(s.chunk(oid(1), 0, 0, 'ab'), XFER_MSG.save);
  assert.equal(item(s.x, oid(1)).state, 'failed');
});

test('no store error text reaches the phone', async () => {
  for (const method of ['createPart', 'append', 'finalize', 'exists'] as const) {
    const s = setup();
    await s.accepted(oid(1), [1]);
    s.store[method] = () => { throw new Error('C:\\secret'); };
    await rejects((async () => { await s.chunk(oid(1), 0, 0, 'a'); await s.call('xfer.end', { offerId: oid(1), file: 0 }); })(), XFER_MSG.save);
  }
});

test('first phone to say yes gets it, the others get offerEnd', async () => {
  const s = setup();
  const { id } = s.x.offerOut([src('a.txt', 'abc')]);
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.deepEqual(s.announced, [{ type: 'offer', offerId: id, count: 1, total: 3, files: [{ name: 'a.txt', size: 3 }], secondsLeft: 120 }]);
  assert.equal(s.x.pending().length, 1);
  assert.deepEqual(await s.call('xfer.answer', { offerId: id, accept: true }), { files: [{ name: 'a.txt', size: 3 }] });
  assert.deepEqual(s.announced.at(-1), { type: 'offerEnd', offerId: id });
  assert.equal(s.x.pending().length, 0);
  assert.deepEqual(await s.call('xfer.answer', { offerId: id, accept: true }), { files: [{ name: 'a.txt', size: 3 }] });
  await rejects(s.call('xfer.answer', { offerId: id, accept: true }, 'd2'), XFER_MSG.unknown);
  const r = await s.call('xfer.read', { offerId: id, file: 0, offset: 0, length: 2, saved: 0 });
  assert.deepEqual(r, { data: b64('ab'), size: 3, eof: false });
  assert.equal((await s.call('xfer.read', { offerId: id, file: 0, offset: 2, length: 262_144, saved: 2 })).eof, true);
  assert.equal(item(s.x, id).done, 2);
  assert.deepEqual(await s.call('xfer.got', { offerId: id, file: 0 }), {});
  assert.deepEqual(await s.call('xfer.got', { offerId: id, file: 0 }), {});
  assert.equal(item(s.x, id).state, 'done');
  assert.equal(item(s.x, id).done, 3);
});

test('noRoom from the phone ends the offer with phoneRoom; declining ends it', async () => {
  const s = setup();
  const a = s.x.offerOut([src('a', 'x')]).id, b = s.x.offerOut([src('b', 'y')]).id;
  assert.deepEqual(await s.call('xfer.answer', { offerId: a, accept: false, noRoom: true }), {});
  assert.deepEqual([item(s.x, a).state, item(s.x, a).error], ['failed', XFER_MSG.phoneRoom]);
  await s.call('xfer.answer', { offerId: b, accept: false });
  assert.equal(item(s.x, b).state, 'declined');
});

test('read past the end, after a change on disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-src-'));
  try {
    const p = join(dir, 'a.txt');
    writeFileSync(p, 'hello');
    const s = setup();
    const { id } = s.x.offerOut([await fileSource(p)]);
    await s.call('xfer.answer', { offerId: id, accept: true });
    const read = (offset: number) => s.call('xfer.read', { offerId: id, file: 0, offset, length: 10, saved: 0 });
    assert.deepEqual(await read(5), { data: '', size: 5, eof: true });
    await rejects(read(6), XFER_MSG.part);
    writeFileSync(p, 'HELLO');
    utimesSync(p, new Date(0), new Date(0));
    await rejects(read(0), XFER_MSG.changed);
    assert.deepEqual([item(s.x, id).state, item(s.x, id).error], ['failed', XFER_MSG.changed]);
    await assert.rejects(fileSource(dir));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('more than 4 waiting refused', async () => {
  const s = setup();
  for (let i = 1; i <= 4; i++) await s.offer(oid(i), [1]);
  await rejects(s.offer(oid(5), [1]), XFER_MSG.many);
  for (let i = 5; i <= 8; i++) await s.offer(oid(i), [1], 'd2');
  await rejects(s.offer(oid(9), [1], 'd3'), XFER_MSG.many);
  assert.throws(() => s.x.offerOut([src('a', 'x')]), (e: Error) => e.message === XFER_MSG.many);
  await s.x.cancel(oid(1));
  await s.offer(oid(9), [1], 'd3');
});

test('10,000 offers do not pile up', async () => {
  const s = setup();
  for (let i = 0; i < 10_000; i++) { await s.offer(oid(i), [1]); await s.call('xfer.cancel', { offerId: oid(i) }); }
  assert.ok(s.x.list().length <= 20);
  assert.equal(await s.call('xfer.state', { offerId: oid(0) }), null);
});

test('rate and time left; waiting while there is no connection; clear', async () => {
  const s = setup();
  await s.accepted(oid(1), [10 * 262_144]);
  const buf = new Uint8Array(262_144);
  await s.chunk(oid(1), 0, 0, buf);
  s.tick(1000);
  assert.equal(item(s.x, oid(1)).rate, null);
  await s.chunk(oid(1), 0, 262_144, buf);
  s.tick(1000);
  await s.chunk(oid(1), 0, 524_288, buf);
  assert.equal(item(s.x, oid(1)).rate, 3 * 262_144 / 2);
  assert.equal(item(s.x, oid(1)).left, 5);
  s.x.connected('d1', false);
  assert.equal(item(s.x, oid(1)).state, 'waiting');
  s.x.connected('d1', true);
  assert.equal(item(s.x, oid(1)).state, 'running');
  assert.equal(s.x.busyIn(), true);
  await s.x.cancel(oid(1));
  assert.equal(s.x.busyIn(), false);
  s.x.clear();
  assert.equal(s.x.list().length, 0);
  assert.equal((await s.call('xfer.state', { offerId: oid(1) })).state, 'cancelled');
});

test('To phone: list newest first, read only listed names', async () => {
  const store = memoryFileStore();
  store.putOut('a.txt', Buffer.from('hello'), 1); store.putOut('b.txt', Buffer.from('x'), 2);
  const t = createToPhone(store);
  assert.deepEqual((await t.list()).map((f) => f.name), ['b.txt', 'a.txt']);
  assert.deepEqual(await t.read({ name: 'a.txt', offset: 1, length: 2 }), { data: b64('el'), size: 5, eof: false });
  await rejects(t.read({ name: '../a.txt', offset: 0, length: 2 }), MSG.notOut);
  await rejects(t.read({ name: 'a.txt', offset: -1, length: 2 }), MSG.chunk);
  store.listOut = async () => { throw new Error('C:\\secret'); };
  await rejects(t.list(), MSG.folder);
});

test('dispatcher: an old app is told to update; list and read still work', async () => {
  const store = memoryFileStore();
  const d = createDispatcher(fakeControls(), { files: createToPhone(store) });
  await rejects(d('file.begin', { name: 'a', size: 1 }), MSG.update);
  await rejects(d('file.chunk', { fileId: 'x', offset: 0, data: '' }), MSG.update);
  assert.deepEqual(await d('file.cancel', { fileId: 'x' }), { saved: false });
  assert.deepEqual(await d('file.list'), []);
  await rejects(d('xfer.offer', {}), "That isn't allowed here.");
});
