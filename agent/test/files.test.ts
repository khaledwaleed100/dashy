import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFiles, memoryFileStore, MSG, type FilesHub } from '../src/files.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { sanitizeName } from '../src/fileNames.ts';
import type { Cmd, CmdArgs } from '../src/protocol.ts';

const b64 = (s: string | Uint8Array) => Buffer.from(s).toString('base64');
const rejects = (p: Promise<unknown>, m: string) => assert.rejects(p, (e: Error) => e.message === m);
const setup = (o: { free?: number; idleMs?: number } = {}) => {
  let t = 1_000_000, n = 0;
  const store = memoryFileStore({ free: o.free });
  const hub = createFiles({ store, now: () => t, idleMs: o.idleMs, newId: () => `id${++n}` });
  return { store, hub, tick: (ms: number) => { t += ms; } };
};
const begin = (h: FilesHub, name: unknown, size: unknown) => h.begin({ name, size });

test('begin: validates name and size', async () => {
  const { hub, store } = setup();
  await rejects(begin(hub, undefined, 5), MSG.name);
  await rejects(begin(hub, 12, 5), MSG.name);
  await rejects(begin(hub, 'x'.repeat(5000), 5), MSG.name);
  for (const bad of [0, -1, NaN, Infinity, 1.5, '10', null, undefined, {}, [], true]) await rejects(begin(hub, 'a.txt', bad), MSG.how);
  await rejects(begin(hub, 'a.txt', 2_147_483_649), MSG.large);
  await rejects(begin(hub, 'a.txt', 2 ** 60), MSG.large);
  assert.equal(store.parts.size, 0);
  assert.deepEqual(await begin(hub, '..\\..\\evil.txt', 2_147_483_648), { fileId: 'id1', received: 0 });
  assert.deepEqual(store.log.filter((l) => l[0] === 'createPart'), [['createPart', 'evil.txt']]);
});

test('begin: free space must cover size x 1.1 + 100 MiB', async () => {
  const size = 1_000_000, need = size * 1.1 + 104_857_600;
  const low = setup({ free: Math.floor(need) - 1 });
  await rejects(begin(low.hub, 'a.bin', size), MSG.space);
  assert.equal(low.store.parts.size, 0);
  const ok = setup({ free: Math.ceil(need) });
  await begin(ok.hub, 'a.bin', size);
  const huge = setup({ free: 5_000_000 });
  await rejects(begin(huge.hub, 'a.bin', 2_147_483_648), MSG.space);
});

test('begin: the fifth unfinished transfer fails, finishing or cancelling frees a slot', async () => {
  const { hub } = setup();
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push((await begin(hub, `f${i}.txt`, 3)).fileId);
  await rejects(begin(hub, 'f5.txt', 3), MSG.many);
  await hub.cancel(ids[0]);
  const again = await begin(hub, 'f5.txt', 3);
  await hub.chunk({ fileId: again.fileId, offset: 0, data: b64('abc') });
  await hub.end(again.fileId);
  await begin(hub, 'f6.txt', 3);
  await rejects(begin(hub, 'f7.txt', 3), MSG.many);
});

test('begin: simultaneous begins cannot exceed four slots', async () => {
  const { hub } = setup();
  const res = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => begin(hub, `f${i}`, 3)));
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 4);
});

test('chunk: in-order writes, then end finalises', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'hello.txt', 11);
  assert.deepEqual(await hub.chunk({ fileId, offset: 0, data: b64('hello ') }), { received: 6 });
  assert.deepEqual(await hub.status(fileId), { received: 6, size: 11, name: 'hello.txt' });
  assert.deepEqual(await hub.chunk({ fileId, offset: 6, data: b64('world') }), { received: 11 });
  assert.deepEqual(await hub.end(fileId), { name: 'hello.txt' });
  assert.equal(Buffer.from(store.files.get('hello.txt')!).toString(), 'hello world');
  assert.equal(store.parts.size, 0);
  await rejects(hub.end(fileId), MSG.gone);
  assert.equal(await hub.status(fileId), null);
});

test('chunk: wrong offset, retries and bad data write nothing and change nothing', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'a.bin', 10);
  await hub.chunk({ fileId, offset: 0, data: b64('abcd') });
  const before = Buffer.from([...store.parts.values()][0]).toString();
  for (const off of [0, 2, 5, 100, -1, 4.5, NaN, '4', null, undefined]) await rejects(hub.chunk({ fileId, offset: off, data: b64('xy') }), MSG.order);
  for (const d of ['', '!!!!', 'abc', 'ab=c', 'a===', 5, null, undefined, {}, b64('x'.repeat(7)), b64('x'.repeat(262_145)), 'A'.repeat(400_000)]) await rejects(hub.chunk({ fileId, offset: 4, data: d }), MSG.chunk);
  assert.equal(Buffer.from([...store.parts.values()][0]).toString(), before);
  assert.deepEqual(await hub.status(fileId), { received: 4, size: 10, name: 'a.bin' });
  await hub.chunk({ fileId, offset: 4, data: b64('efghij') }); // still works
});

test('chunk: more than the declared size is refused, 262144 bytes are accepted', async () => {
  const { hub } = setup();
  const a = await begin(hub, 'a', 300_000);
  assert.deepEqual(await hub.chunk({ fileId: a.fileId, offset: 0, data: b64(new Uint8Array(262_144)) }), { received: 262_144 });
  await rejects(hub.chunk({ fileId: a.fileId, offset: 262_144, data: b64(new Uint8Array(40_000)) }), MSG.chunk);
  await rejects(hub.chunk({ fileId: a.fileId, offset: 262_144, data: b64(new Uint8Array(262_145)) }), MSG.chunk);
});

test('unknown or expired ids', async () => {
  const { hub } = setup();
  for (const id of ['nope', '', 5, null, undefined, {}, '__proto__', 'constructor']) {
    await rejects(hub.chunk({ fileId: id, offset: 0, data: b64('a') }), MSG.gone);
    assert.equal(await hub.status(id), null);
    await rejects(hub.end(id), MSG.gone);
    await hub.cancel(id); // quiet
  }
});

test('end before the last byte discards the part', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'a.txt', 10);
  await hub.chunk({ fileId, offset: 0, data: b64('abc') });
  await rejects(hub.end(fileId), MSG.incomplete);
  assert.equal(store.parts.size, 0);
  assert.equal(store.files.size, 0);
  await rejects(hub.end(fileId), MSG.gone);
});

test('end picks a unique name against the store', async () => {
  const { hub, store } = setup();
  store.files.set('a.txt', new Uint8Array([1]));
  store.files.set('a (2).txt', new Uint8Array([1]));
  const { fileId } = await begin(hub, 'a.txt', 2);
  await hub.chunk({ fileId, offset: 0, data: b64('hi') });
  assert.deepEqual(await hub.end(fileId), { name: 'a (3).txt' });
  assert.equal(Buffer.from(store.files.get('a.txt')!).length, 1); // never overwritten
  assert.equal(Buffer.from(store.files.get('a (3).txt')!).toString(), 'hi');
});

test('end: a name that appears between the check and the rename moves on to the next one', async () => {
  const { hub, store } = setup();
  const real = store.finalize;
  let first = true;
  store.finalize = async (h, n) => { if (first) { first = false; store.files.set(n, new Uint8Array([9])); } return real(h, n); };
  const { fileId } = await begin(hub, 'r.txt', 1);
  await hub.chunk({ fileId, offset: 0, data: b64('z') });
  assert.deepEqual(await hub.end(fileId), { name: 'r (2).txt' });
  assert.deepEqual([...store.files.get('r.txt')!], [9]);
});

test('a failing write or rename discards the part and frees the slot', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'a.txt', 4);
  const append = store.append;
  store.append = async () => { throw new Error('disk full'); };
  await rejects(hub.chunk({ fileId, offset: 0, data: b64('ab') }), MSG.save);
  store.append = append;
  assert.equal(store.parts.size, 0);
  await rejects(hub.end(fileId), MSG.gone);
  const b = await begin(hub, 'b.txt', 1);
  await hub.chunk({ fileId: b.fileId, offset: 0, data: b64('x') });
  store.finalize = async () => { throw new Error('locked'); };
  await rejects(hub.end(b.fileId), MSG.save);
  assert.equal(store.parts.size, 0);
  for (let i = 0; i < 4; i++) await begin(hub, `s${i}`, 1); // all four slots are free
});

test('cancel discards the part and frees the slot; unknown id is a quiet success', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'a.txt', 5);
  await hub.chunk({ fileId, offset: 0, data: b64('ab') });
  await hub.cancel(fileId);
  assert.equal(store.parts.size, 0);
  assert.equal(await hub.status(fileId), null);
  await hub.cancel(fileId);
  await hub.cancel('never-existed');
});

test('idle expiry: lazily on the next call and by expire()', async () => {
  const { hub, store, tick } = setup({ idleMs: 600_000 });
  const a = await begin(hub, 'a', 5), b = await begin(hub, 'b', 5);
  tick(599_999);
  assert.ok(await hub.status(a.fileId)); // status counts as activity for a
  tick(2);
  await hub.expire(); // b idle for 600 001
  assert.equal(await hub.status(b.fileId), null);
  assert.equal(store.parts.size, 1);
  tick(600_001);
  await rejects(hub.chunk({ fileId: a.fileId, offset: 0, data: b64('x') }), MSG.gone); // lazy
  assert.equal(store.parts.size, 0);
  const c = await begin(hub, 'c', 5);
  tick(600_001);
  await hub.list(); // any call sweeps
  assert.equal(store.parts.size, 0);
  void c;
});

test('expiry: a chunk keeps the transfer alive, and the default idle time is 600 000 ms', async () => {
  let t = 0;
  const store = memoryFileStore();
  const hub = createFiles({ store, now: () => t });
  const { fileId } = await hub.begin({ name: 'a', size: 100 });
  for (let i = 0; i < 5; i++) { t += 500_000; await hub.chunk({ fileId, offset: i, data: b64('x') }); }
  assert.equal((await hub.status(fileId))?.received, 5);
  t += 600_000;
  assert.equal(await hub.status(fileId), null);
});

test('concurrent chunks for one id are processed in order', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'o.txt', 9);
  const real = store.append;
  store.append = async (h, b) => { await new Promise((r) => setTimeout(r, b.length === 3 ? 20 : 0)); return real(h, b); };
  const r = await Promise.allSettled([
    hub.chunk({ fileId, offset: 0, data: b64('abc') }),
    hub.chunk({ fileId, offset: 3, data: b64('def') }),
    hub.chunk({ fileId, offset: 6, data: b64('ghi') }),
    hub.chunk({ fileId, offset: 6, data: b64('ghi') }), // duplicate: rejected, nothing written
  ]);
  assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
  assert.equal(await hub.end(fileId).then((x) => x.name), 'o.txt');
  assert.equal(Buffer.from(store.files.get('o.txt')!).toString(), 'abcdefghi');
});

test('cancel waits for a write in flight and leaves no part', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'o.txt', 9);
  const real = store.append;
  store.append = async (h, b) => { await new Promise((r) => setTimeout(r, 15)); return real(h, b); };
  const w = hub.chunk({ fileId, offset: 0, data: b64('abc') }).catch(() => 'err');
  await hub.cancel(fileId);
  await w;
  assert.equal(store.parts.size, 0);
});

test('list: newest first, capped at 200, passes fields through', async () => {
  const { hub, store } = setup();
  for (let i = 0; i < 250; i++) store.putOut(`f${i}.txt`, new Uint8Array(i), i);
  const l = await hub.list();
  assert.equal(l.length, 200);
  assert.deepEqual(l[0], { name: 'f249.txt', size: 249, at: 249 });
  assert.deepEqual(l[199], { name: 'f50.txt', size: 50, at: 50 });
});

test('read: only listed names, clamps length, base64, eof', async () => {
  const { hub, store } = setup();
  const data = new Uint8Array(300_000).map((_, i) => i % 251);
  store.putOut('photo.jpg', data);
  const a = await hub.read({ name: 'photo.jpg', offset: 0, length: 999_999 });
  assert.equal(Buffer.from(a.data, 'base64').length, 262_144);
  assert.equal(a.size, 300_000);
  assert.equal(a.eof, false);
  const b = await hub.read({ name: 'photo.jpg', offset: 262_144, length: 262_144 });
  assert.equal(b.eof, true);
  assert.deepEqual(Buffer.concat([Buffer.from(a.data, 'base64'), Buffer.from(b.data, 'base64')]), Buffer.from(data));
  assert.equal((await hub.read({ name: 'photo.jpg', offset: 10, length: 5 })).eof, false);
  assert.equal((await hub.read({ name: 'photo.jpg', offset: 299_995, length: 5 })).eof, true);
  assert.equal((await hub.read({ name: 'photo.jpg', offset: 999_999, length: 5 })).data, '');
  for (const n of ['../photo.jpg', 'PHOTO.JPG', 'photo.jpg ', 'sub/photo.jpg', 'C:\\x', '', 5, null, undefined, 'nope']) await rejects(hub.read({ name: n, offset: 0, length: 5 }), MSG.notOut);
  for (const off of [-1, 1.5, NaN, '0', null, undefined, Infinity]) await rejects(hub.read({ name: 'photo.jpg', offset: off, length: 5 }), MSG.chunk);
  for (const len of [0, -5, 2.5, NaN, '5', undefined, Infinity]) await rejects(hub.read({ name: 'photo.jpg', offset: 0, length: len }), MSG.chunk);
  assert.deepEqual(store.log.filter((l) => l[0] === 'readOut').every((l) => l[1] === 'photo.jpg'), true);
});

test('read: a file that vanished after listing reports it is gone', async () => {
  const { hub, store } = setup();
  store.putOut('a.txt', new Uint8Array(3));
  store.readOut = async () => { throw new Error('ENOENT'); };
  await rejects(hub.read({ name: 'a.txt', offset: 0, length: 3 }), MSG.notOut);
});

// ---- dispatcher ----
const dispatcher = (files?: FilesHub, extra: { cooldownMs?: number } = {}) => createDispatcher(fakeControls(), { files, ...extra });
const call = (d: ReturnType<typeof dispatcher>, cmd: Cmd, args?: CmdArgs) => d(cmd, args);

test('dispatcher: all seven commands, end to end', async () => {
  const { hub, store } = setup();
  const d = dispatcher(hub);
  const { fileId } = (await call(d, 'file.begin', { name: 'x.txt', size: 4 })) as { fileId: string };
  assert.deepEqual(await call(d, 'file.chunk', { fileId, offset: 0, data: b64('ab') }), { received: 2 });
  assert.deepEqual(await call(d, 'file.status', { fileId }), { received: 2, size: 4, name: 'x.txt' });
  assert.deepEqual(await call(d, 'file.chunk', { fileId, offset: 2, data: b64('cd') }), { received: 4 });
  assert.deepEqual(await call(d, 'file.end', { fileId }), { name: 'x.txt' });
  const c = (await call(d, 'file.begin', { name: 'y', size: 4 })) as { fileId: string };
  await call(d, 'file.cancel', { fileId: c.fileId });
  assert.equal(store.parts.size, 0);
  store.putOut('out.bin', new Uint8Array([1, 2, 3]));
  assert.deepEqual(await call(d, 'file.list'), [{ name: 'out.bin', size: 3, at: 1 }]);
  assert.deepEqual(await call(d, 'file.read', { name: 'out.bin', offset: 0, length: 10 }), { data: 'AQID', size: 3, eof: true });
});

test('dispatcher: bad arguments get plain messages', async () => {
  const { hub } = setup();
  const d = dispatcher(hub);
  await rejects(call(d, 'file.begin', { size: 5 }), 'Which file?');
  await rejects(call(d, 'file.begin', { name: '', size: 5 }), 'Which file?');
  await rejects(call(d, 'file.begin', { name: 'a', size: 0 }), 'How big is that file?');
  await rejects(call(d, 'file.begin', { name: 'a', size: '5' as unknown as number }), 'How big is that file?');
  await rejects(call(d, 'file.begin', { name: 'a' }), 'How big is that file?');
  await rejects(call(d, 'file.begin', { name: 'a', size: 3e9 }), MSG.large);
  await rejects(call(d, 'file.begin', { name: 5 as unknown as string, size: 5 }), MSG.name);
  for (const cmd of ['file.chunk', 'file.status', 'file.end', 'file.cancel'] as Cmd[]) {
    await rejects(call(d, cmd, {}), 'Which file?');
    await rejects(call(d, cmd), 'Which file?');
    await rejects(call(d, cmd, { fileId: 7 as unknown as string }), 'Which file?');
    await rejects(call(d, cmd, { fileId: '' }), 'Which file?');
  }
  await rejects(call(d, 'file.read', { offset: 0, length: 5 }), 'Which file?');
  await rejects(call(d, 'file.read', { name: 'a', offset: -1, length: 5 }), MSG.chunk);
  await rejects(call(d, 'file.chunk', { fileId: 'zz', offset: 0, data: 'AA==' }), MSG.gone);
});

test('dispatcher: without a hub every file command says so', async () => {
  const d = dispatcher(undefined);
  for (const cmd of ['file.begin', 'file.chunk', 'file.status', 'file.end', 'file.cancel', 'file.list', 'file.read'] as Cmd[]) {
    await rejects(call(d, cmd, { fileId: 'a', name: 'a', size: 1, offset: 0, length: 1, data: 'AA==' }), 'Files are not available on this laptop.');
  }
});

test('dispatcher: file commands are never rate-limited', async () => {
  const { hub } = setup();
  const d = dispatcher(hub, { cooldownMs: 60_000 });
  const { fileId } = (await call(d, 'file.begin', { name: 'a', size: 100 })) as { fileId: string };
  for (let i = 0; i < 50; i++) {
    await call(d, 'file.status', { fileId });
    await call(d, 'file.list');
    await call(d, 'file.cancel', { fileId: 'x' });
    await call(d, 'file.chunk', { fileId, offset: i, data: b64('a') });
  }
});

// ---- review fixes ----
const ready = async (hub: FilesHub, name: string, body = 'xy') => {
  const { fileId } = await begin(hub, name, body.length);
  await hub.chunk({ fileId, offset: 0, data: b64(body) });
  return fileId;
};

test('two concurrent ends of the same name with many existing copies both land, nothing is discarded', async () => {
  for (const existing of [0, 1, 4, 5, 6, 50, 60]) {
    const { hub, store } = setup();
    store.files.set('image.jpg', new Uint8Array([1]));
    for (let i = 2; i <= existing; i++) store.files.set(`image (${i}).jpg`, new Uint8Array([1]));
    const a = await ready(hub, 'image.jpg', 'aa'), b = await ready(hub, 'image.jpg', 'bb');
    const [ra, rb] = await Promise.all([hub.end(a), hub.end(b)]);
    assert.notEqual(ra.name, rb.name, `existing ${existing}`);
    assert.equal(Buffer.from(store.files.get(ra.name)!).toString(), 'aa');
    assert.equal(Buffer.from(store.files.get(rb.name)!).toString(), 'bb');
    assert.equal(store.parts.size, 0);
  }
});

test('a lost rename race with 5+ taken names does not use up the retry budget', async () => {
  const { hub, store } = setup();
  store.files.set('r.txt', new Uint8Array([1]));
  for (let i = 2; i <= 8; i++) store.files.set(`r (${i}).txt`, new Uint8Array([1]));
  const real = store.finalize;
  let raced = 0;
  store.finalize = async (h, n) => { if (raced++ < 3) store.files.set(n, new Uint8Array([9])); return real(h, n); };
  const id = await ready(hub, 'r.txt');
  assert.deepEqual(await hub.end(id), { name: 'r (12).txt' });
});

test('no store error text ever reaches a hub caller', async () => {
  const methods = ['freeBytes', 'createPart', 'append', 'finalize', 'exists', 'discard', 'cleanStale', 'listOut', 'readOut'] as const;
  const cmds = ['begin', 'chunk', 'status', 'end', 'endFull', 'cancel', 'list', 'read', 'expire'] as const;
  const secret = 'C:\\secret\\path';
  const booms: Array<() => unknown> = [
    async () => { throw new Error(secret); },
    () => { throw new Error(secret); }, // synchronous
    async () => { throw secret; },
    async () => { throw { message: secret }; },
    () => { throw undefined; },
  ];
  const reached = new Set<string>();
  for (const [b, boom] of booms.entries()) {
    for (const m of methods) {
      for (const c of cmds) {
        const { hub, store, tick } = setup();
        store.putOut('o.bin', new Uint8Array(4));
        const id = await begin(hub, 'p.txt', 4).then((x) => x.fileId);
        await hub.chunk({ fileId: id, offset: 0, data: b64(c === 'endFull' ? 'abcd' : 'ab') });
        (store as unknown as Record<string, unknown>)[m] = () => { reached.add(`${m}:${c}`); return boom(); };
        if (c === 'expire') tick(700_000);
        const run: Record<string, () => Promise<unknown>> = {
          begin: () => begin(hub, 'q.txt', 4),
          chunk: () => hub.chunk({ fileId: id, offset: 2, data: b64('cd') }),
          status: () => hub.status(id),
          end: () => hub.end(id),
          endFull: () => hub.end(id),
          cancel: () => hub.cancel(id),
          list: () => hub.list(),
          read: () => hub.read({ name: 'o.bin', offset: 0, length: 4 }),
          expire: () => hub.expire(),
        };
        try { await run[c](); } catch (e) {
          assert.ok(e instanceof Error && !/secret|C:/.test(e.message), `boom ${b}: ${m} leaked through ${c}: ${String((e as Error)?.message ?? e)}`);
        }
      }
    }
  }
  for (const pair of ['freeBytes:begin', 'createPart:begin', 'append:chunk', 'discard:end', 'exists:endFull', 'finalize:endFull', 'discard:cancel', 'listOut:list', 'listOut:read', 'readOut:read', 'discard:expire']) {
    assert.ok(reached.has(pair), `the store was never reached: ${pair}`);
  }
});

test('begin: a store failure becomes the plain save message and frees the slot', async () => {
  for (const m of ['freeBytes', 'createPart'] as const) {
    const { hub, store } = setup();
    const real = store[m];
    (store as unknown as Record<string, unknown>)[m] = async () => { throw new Error('EACCES C:\\Users\\Bob'); };
    await rejects(begin(hub, 'a', 3), MSG.save);
    (store as unknown as Record<string, unknown>)[m] = real;
    for (let i = 0; i < 4; i++) await begin(hub, `s${i}`, 1);
  }
});

test('list and read use a plain message when the folder cannot be read', async () => {
  const { hub, store } = setup();
  store.listOut = async () => { throw new Error('EPERM C:\\x'); };
  await rejects(hub.list(), MSG.folder);
  await rejects(hub.read({ name: 'a', offset: 0, length: 1 }), MSG.folder);
});

test('a store call that never settles in begin times out, frees the slot and cleans a late part', async () => {
  const store = memoryFileStore();
  const hub = createFiles({ store, storeTimeoutMs: 20 });
  const realFree = store.freeBytes;
  store.freeBytes = () => new Promise<number>(() => {});
  await rejects(begin(hub, 'a', 3), MSG.save);
  store.freeBytes = realFree;
  const realCreate = store.createPart;
  let release!: () => void;
  store.createPart = (n) => new Promise((res) => { release = () => res(realCreate(n)); });
  const p = begin(hub, 'b', 3);
  await rejects(p, MSG.save);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.parts.size, 0); // the late part was discarded
  store.createPart = realCreate;
  for (let i = 0; i < 4; i++) await begin(hub, `s${i}`, 1);
});

test('an operation stuck longer than idleMs is dropped by the sweep, freeing its slot', async () => {
  const { hub, store, tick } = setup({ idleMs: 1000 });
  const { fileId } = await begin(hub, 'a', 4);
  store.append = () => new Promise<void>(() => {});
  void hub.chunk({ fileId, offset: 0, data: b64('ab') }).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 5));
  tick(1001);
  await hub.expire();
  assert.equal(await hub.status(fileId), null);
  assert.equal(store.parts.size, 0);
});

test('a hung discard does not block lazy sweeps of unrelated calls', async () => {
  const { hub, store, tick } = setup({ idleMs: 1000 });
  await begin(hub, 'a', 4);
  store.discard = () => new Promise<void>(() => {});
  tick(1001);
  const r = await Promise.race([hub.list(), new Promise((res) => setTimeout(() => res('hung'), 200))]);
  assert.notEqual(r, 'hung');
});

test('free space: bytes the other unfinished transfers still need are subtracted', async () => {
  const need = (n: number) => n * 1.1 + 104_857_600;
  const { hub } = setup({ free: Math.ceil(need(1_000_000_000)) + 10 });
  await begin(hub, 'a', 1_000_000_000);
  await rejects(begin(hub, 'b', 1_000_000_000), MSG.space);
  const four = setup({ free: Math.ceil(need(2_147_483_648)) });
  await begin(four.hub, 'a', 2_147_483_648);
  for (let i = 0; i < 3; i++) await rejects(begin(four.hub, `b${i}`, 2_147_483_648), MSG.space);
  // bytes already received are no longer owed
  const { hub: h2 } = setup({ free: Math.ceil(need(10)) + 100 });
  const a = await begin(h2, 'a', 100);
  await h2.chunk({ fileId: a.fileId, offset: 0, data: b64(new Uint8Array(100)) });
  await begin(h2, 'b', 10);
});

test('cancel during the final rename keeps the file and says so', async () => {
  const { hub, store } = setup();
  const id = await ready(hub, 'k.txt', 'abc');
  const real = store.finalize;
  let gate!: () => void;
  const hold = new Promise<void>((r) => { gate = r; });
  store.finalize = async (h, n) => { await hold; return real(h, n); };
  const e = hub.end(id);
  await new Promise((r) => setTimeout(r, 5));
  const c = hub.cancel(id);
  gate();
  assert.deepEqual(await c, { saved: true, name: 'k.txt' });
  assert.deepEqual(await e, { name: 'k.txt' });
  assert.equal(Buffer.from(store.files.get('k.txt')!).toString(), 'abc');
  assert.equal(store.parts.size, 0);
  assert.deepEqual(await hub.cancel(id), { saved: false });
  const b = await begin(hub, 'z', 3);
  assert.deepEqual(await hub.cancel(b.fileId), { saved: false });
});

// ---- second review ----
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('begin has ONE deadline for all its store calls', async () => {
  const store = memoryFileStore();
  const hub = createFiles({ store, storeTimeoutMs: 100 });
  const free = store.freeBytes, create = store.createPart;
  store.freeBytes = async () => { await wait(70); return free(); };
  store.createPart = async (n) => { await wait(70); return create(n); };
  await rejects(begin(hub, 'a', 3), MSG.save);
  await wait(100);
  assert.equal(store.parts.size, 0); // the late part was discarded
  store.freeBytes = free; store.createPart = create;
  for (let i = 0; i < 4; i++) await begin(hub, `s${i}`, 1);
});

test('simultaneous begins: only accepted transfers are counted against free space', async () => {
  const need = (n: number) => Math.ceil(n * 1.1 + 104_857_600);
  const one = setup({ free: need(1_000_000_000) + 10 });
  const r = await Promise.allSettled([begin(one.hub, 'a', 1_000_000_000), begin(one.hub, 'b', 1_000_000_000)]);
  assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'rejected']);
  assert.equal((r[1] as PromiseRejectedResult).reason.message, MSG.space);
  const mixed = setup({ free: need(1024) + 10_000 });
  const m = await Promise.allSettled([begin(mixed.hub, 'big', 2_147_483_648), begin(mixed.hub, 'small', 1024)]);
  assert.deepEqual(m.map((x) => x.status), ['rejected', 'fulfilled']);
  const m2 = await Promise.allSettled([begin(mixed.hub, 'small2', 1024), begin(mixed.hub, 'big2', 2_147_483_648)]);
  assert.equal(m2[0].status, 'fulfilled');
});

test('a stuck append that settles after the sweep discarded is discarded again', async () => {
  for (const outcome of ['resolve', 'reject'] as const) {
    const { hub, store, tick } = setup({ idleMs: 1000 });
    const { fileId } = await begin(hub, 'a', 4);
    let settle!: () => void;
    store.append = (h, bytes) => new Promise<void>((res, rej) => {
      settle = () => { store.parts.set(h, bytes); if (outcome === 'resolve') res(); else rej(new Error('late')); };
    });
    const c = hub.chunk({ fileId, offset: 0, data: b64('ab') });
    const failed = rejects(c, outcome === 'resolve' ? MSG.gone : MSG.save);
    await wait(5);
    tick(1001);
    await hub.expire();
    assert.equal(store.parts.size, 0);
    settle();
    await failed;
    await wait(5);
    assert.equal(store.parts.size, 0, outcome);
  }
});

test('a discard that throws synchronously never escapes', async () => {
  const { hub, store } = setup();
  const { fileId } = await begin(hub, 'a', 4);
  store.discard = () => { throw new Error('C:\\secret'); };
  await rejects(hub.end(fileId), MSG.incomplete);
});

test('begins whose replies were lost leave slots for the retry of a single-file send', async () => {
  // the phone tries file.begin up to 3 times; two replies are lost, the third arrives
  const { hub, store } = setup();
  await begin(hub, 'photo.jpg', 4);
  await begin(hub, 'photo.jpg', 4);
  const { fileId } = await begin(hub, 'photo.jpg', 4);
  await hub.chunk({ fileId, offset: 0, data: b64('abcd') });
  assert.deepEqual(await hub.end(fileId), { name: 'photo.jpg' });
  assert.equal(store.parts.size, 2);
  // all three lost, then the user taps Retry: the fourth slot still takes it
  const b = setup();
  for (let i = 0; i < 3; i++) await begin(b.hub, 'photo.jpg', 4);
  await begin(b.hub, 'photo.jpg', 4);
});

// ---- seeded fuzz ----
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

test('fuzz: 6000 hostile calls through the dispatcher', async () => {
  const rand = rng(20261222);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  let t = 0;
  const store = memoryFileStore({ free: 4_000_000_000 });
  const hub = createFiles({ store, now: () => t, idleMs: 5_000, newId: (() => { let n = 0; return () => `t${++n}`; })() });
  const d = createDispatcher(fakeControls(), { files: hub, cooldownMs: 0 });
  for (let i = 0; i < 20; i++) store.putOut(`out${i}.bin`, new Uint8Array(1000 + i), i);
  const names: unknown[] = ['a.txt', '..\\..\\x', '../../etc/passwd', 'C:\\Windows\\win.ini', '\\\\srv\\share\\f', 'CON', 'nul.txt', 'a:b', 'x\u0000y', 'trail. ', '.', '..', '', ' ', 'x'.repeat(3000), 'ok'.repeat(60) + '.jpeg', '\u202Efdp.exe', '\uD800', 'file.txt:Zone.Identifier', 'out3.bin', '../out3.bin', 5, null, undefined, {}, [], true, '__proto__', 'a/b/c.txt'];
  const nums: unknown[] = [0, 1, 2, 3, 5, 10, 100, 262_144, 262_145, 2_147_483_648, 2_147_483_649, 1e18, -1, 1.5, NaN, Infinity, -Infinity, '5', null, undefined, {}, [], true];
  const datas: unknown[] = [b64('abc'), b64('hello world'), b64(new Uint8Array(1000)), '', 'AAAA', '!!!', 'AA=', 'A'.repeat(500_000), 5, null, undefined, {}, [], b64(new Uint8Array(262_145))];
  const cmds: Cmd[] = ['file.begin', 'file.chunk', 'file.status', 'file.end', 'file.cancel', 'file.list', 'file.read'];
  const ids: unknown[] = [];
  const idArg = (): unknown => (rand() < 0.7 && ids.length ? pick(ids) : pick<unknown>(['nope', '', 7, null, undefined, {}, '__proto__', 't1', 't2']));
  const sizes = new Map<string, number>(), received = new Map<string, number>(), inflight: Promise<void>[] = [];
  for (let i = 0; i < 6000; i++) {
    if (rand() < 0.05) t += pick([100, 1_000, 6_000]);
    const guided = rand() < 0.4;
    let cmd = guided ? pick<Cmd>(['file.begin', 'file.chunk', 'file.chunk', 'file.end', 'file.end', 'file.read', 'file.status']) : pick(cmds);
    const args: Record<string, unknown> = {};
    if (rand() < 0.9) args.name = pick(names);
    if (rand() < 0.9) args.size = rand() < 0.6 ? pick([1, 3, 11, 300_000, 100_000_000]) : pick(nums);
    if (rand() < 0.9) args.fileId = idArg();
    if (rand() < 0.9) args.offset = rand() < 0.5 ? Math.floor(rand() * 12) : pick(nums);
    if (rand() < 0.9) args.length = pick(nums);
    if (rand() < 0.9) args.data = pick(datas);
    if (cmd === 'file.cancel' && rand() < 0.9) cmd = 'file.list'; // keep most transfers alive long enough to finish
    if (guided) { // guided: mostly valid arguments with at most one hostile field
      const id = ids.length ? (ids[ids.length - 1 - Math.floor(rand() * Math.min(3, ids.length))] as string) : 'none';
      const good: Record<string, unknown> = cmd === 'file.begin' ? { name: `g${i}_${i % 2 ? 2 : 4}.txt`, size: i % 2 ? 2 : 4 }
        : cmd === 'file.chunk' ? { fileId: id, offset: received.get(id) ?? 0, data: b64('ab') }
        : cmd === 'file.read' ? { name: `out${i % 20}.bin`, offset: 0, length: 100 } : { fileId: id };
      for (const a of Object.keys(args)) delete args[a];
      Object.assign(args, good);
      if (rand() < 0.3) { const k = pick(Object.keys(good)); args[k] = k === 'name' || k === 'fileId' ? pick(names) : pick(nums); }
    }
    const exec = async (): Promise<void> => {
      let r: unknown;
      try { r = await d(cmd, args as CmdArgs); } catch (e) { assert.ok(e instanceof Error && typeof e.message === 'string' && e.message.length > 0, `non-Error thrown ${String(e)}`); return; }
      if (cmd === 'file.chunk') received.set(args.fileId as string, (r as { received: number }).received);
      if (cmd === 'file.begin') { const x = r as { fileId: string }; ids.push(x.fileId); sizes.set(x.fileId, args.size as number); }
    };
    // part of the run is concurrent: up to three operations in flight at once
    if (rand() < 0.35) inflight.push(exec());
    else { await Promise.all(inflight.splice(0)); await exec(); }
  }
  await Promise.all(inflight.splice(0));
  // hostile ids from `ids` may be stale; anything that did land is a sanitised name, inside limits
  for (const l of store.log) if (l[0] === 'createPart') assert.equal(sanitizeName(l[1]), l[1], `unsanitised name ${String(l[1])}`);
  for (const l of store.log) if (l[0] === 'finalize' || l[0] === 'exists') assert.ok(typeof l[1] === 'string' && l[1].length <= 150 && !/[\\/:<>"|?*\u0000-\u001f]/.test(l[1]), `bad name ${String(l[1])}`);
  for (const l of store.log) if (l[0] === 'readOut') assert.match(String(l[1]), /^out\d+\.bin$/);
  const declared = (n: string) => /^g\d+_(\d+)(?: \(\d+\))?\.txt/.exec(n)?.[1];
  let checkedFiles = 0;
  for (const [h, bytes] of store.parts) {
    assert.ok(bytes.length <= 100_000_000 && h.endsWith('.part'));
    const d0 = declared(h);
    if (d0) assert.ok(bytes.length <= Number(d0), `part ${h} longer than declared`);
  }
  for (const [n, bytes] of store.files) { const d0 = declared(n); if (d0) { assert.equal(bytes.length, Number(d0), `file ${n} length`); checkedFiles++; } }
  assert.ok(checkedFiles > 10, `checked ${checkedFiles} finalised files`);
  for (const [n, bytes] of store.files) assert.ok(bytes.length >= 1 && bytes.length <= 100_000_000 && n.length <= 150, n);
  assert.ok(store.parts.size <= 4, `parts ${store.parts.size}`);
  assert.ok(store.log.filter((l) => l[0] === 'createPart').length > 50, 'fuzz made transfers');
  assert.ok(store.log.filter((l) => l[0] === 'finalize').length > 20, 'fuzz finished transfers');
  assert.ok(store.log.filter((l) => l[0] === 'readOut').length > 20, 'fuzz read files');
  // the hub is still usable
  t += 10_000; await hub.expire();
  assert.deepEqual([...store.parts.keys()], []);
  const f = await hub.begin({ name: 'after.txt', size: 2 });
  await hub.chunk({ fileId: f.fileId, offset: 0, data: b64('ok') });
  assert.equal((await hub.end(f.fileId)).name.startsWith('after'), true);
});
