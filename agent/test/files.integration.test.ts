import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../src/server.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { createFiles, MSG } from '../src/files.ts';
import { nodeFileStore } from '../src/nodeFileStore.ts';

const CHUNK = 262_144;
type Client = { call(cmd: string, args?: Record<string, unknown>): Promise<any>; ok(cmd: string, args?: Record<string, unknown>): Promise<any>; close(): void };

async function rig(o: { free?: number } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'dashy-int-')));
  const dir = join(root, 'Downloads', 'Dashy'), outDir = join(dir, 'To phone');
  const store = nodeFileStore({ dir, listTtlMs: 0, free: o.free === undefined ? undefined : async () => o.free! });
  const files = createFiles({ store });
  const server = await startServer({ port: 0, token: 'tok', intervalMs: 1000, dispatchFor: (clipboard) => createDispatcher(fakeControls(), { clipboard, files }) });
  const connect = (): Promise<Client> => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, { maxPayload: 64_000_000 });
    const waiting = new Map<number, (m: any) => void>();
    let n = 0;
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.type === 'result') waiting.get(m.id)?.(m); });
    ws.on('error', reject);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', token: 'tok' }));
      const call = (cmd: string, args: Record<string, unknown> = {}) => new Promise<any>((res) => { const id = ++n; waiting.set(id, res); ws.send(JSON.stringify({ type: 'cmd', id, cmd, args })); });
      resolve({
        call,
        ok: async (cmd, args) => { const r = await call(cmd, args); assert.equal(r.ok, true, `${cmd}: ${r.error}`); return r.data; },
        close: () => ws.close(),
      });
    });
  });
  const cleanup = async () => { await server.close(); fs.rmSync(root, { recursive: true, force: true }); };
  return { root, dir, outDir, connect, cleanup };
}
// Every file and folder under root with its size, to prove nothing changed outside the folder.
const snapshot = (root: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); out.push(p.slice(root.length) + (e.isDirectory() ? '/' : ':' + fs.lstatSync(p).size)); if (e.isDirectory()) walk(p); } };
  walk(root);
  return out.sort();
};
const send = async (c: Client, name: string, data: Buffer, from = 0, upTo = data.length) => {
  const { fileId } = await c.ok('file.begin', { name, size: data.length });
  for (let off = from; off < upTo; off += CHUNK) await c.ok('file.chunk', { fileId, offset: off, data: data.subarray(off, Math.min(off + CHUNK, upTo)).toString('base64') });
  return fileId as string;
};
const partsIn = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith('.part'));

test('5 MB in 256 KiB chunks lands byte-identical, no .part left', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    const data = randomBytes(5 * 1024 * 1024);
    const id = await send(c, 'photo.bin', data);
    assert.equal(partsIn(r.dir).length, 1);
    assert.deepEqual(await c.ok('file.end', { fileId: id }), { name: 'photo.bin' });
    assert.ok(fs.readFileSync(join(r.dir, 'photo.bin')).equals(data));
    assert.deepEqual(partsIn(r.dir), []);
  } finally { c.close(); await r.cleanup(); }
});

test('a chunk of ~350 KB of base64 (authed message limit is 16 MB, not 4096) is accepted', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    const data = randomBytes(CHUNK);
    const { fileId } = await c.ok('file.begin', { name: 'big-chunk.bin', size: data.length });
    const b64 = data.toString('base64');
    assert.ok(b64.length > 349_000);
    assert.deepEqual(await c.ok('file.chunk', { fileId, offset: 0, data: b64 }), { received: CHUNK });
    await c.ok('file.end', { fileId });
    assert.ok(fs.readFileSync(join(r.dir, 'big-chunk.bin')).equals(data));
  } finally { c.close(); await r.cleanup(); }
});

test('interrupted after 3 chunks, reconnect, file.status, continue: byte-identical; stale offset refused without corruption', async () => {
  const r = await rig(); const c1 = await r.connect();
  const data = randomBytes(5 * CHUNK + 1234);
  const id = await send(c1, 'resume.bin', data, 0, 3 * CHUNK);
  c1.close();
  await new Promise((res) => setTimeout(res, 50));
  const c2 = await r.connect();
  try {
    const st = await c2.ok('file.status', { fileId: id });
    assert.deepEqual(st, { received: 3 * CHUNK, size: data.length, name: 'resume.bin' });
    const stale = await c2.call('file.chunk', { fileId: id, offset: CHUNK, data: data.subarray(CHUNK, 2 * CHUNK).toString('base64') });
    assert.deepEqual([stale.ok, stale.error], [false, MSG.order]);
    assert.equal((await c2.ok('file.status', { fileId: id })).received, 3 * CHUNK);
    for (let off = st.received; off < data.length; off += CHUNK) await c2.ok('file.chunk', { fileId: id, offset: off, data: data.subarray(off, Math.min(off + CHUNK, data.length)).toString('base64') });
    await c2.ok('file.end', { fileId: id });
    assert.ok(fs.readFileSync(join(r.dir, 'resume.bin')).equals(data));
    assert.deepEqual(partsIn(r.dir), []);
  } finally { c2.close(); await r.cleanup(); }
});

test('hostile names never create anything outside the Dashy folder', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    await r.connect().then((x) => x.call('file.list')); // creates To phone
    const before = snapshot(r.root);
    const names = ['../../x', '..\\..\\x', 'C:\\x', '\\\\server\\share\\x', '/etc/passwd', 'con', 'CON.txt', 'a:b', 'a:b:$DATA', 'x'.repeat(400), 'nul\0byte.txt', 'trail. . ', '..', '.', '', '<>|?*', 'é\u202etxt.exe'];
    for (const name of names) {
      const res = await c.call('file.begin', { name, size: 3 });
      if (!res.ok) { assert.equal(res.error, name === '' ? 'Which file?' : MSG.name, JSON.stringify(name)); continue; }
      await c.ok('file.chunk', { fileId: res.data.fileId, offset: 0, data: Buffer.from('abc').toString('base64') });
      await c.ok('file.end', { fileId: res.data.fileId });
    }
    const after = snapshot(r.root);
    const added = after.filter((p) => !before.includes(p));
    assert.ok(added.length > 0);
    for (const p of added) assert.ok(p.startsWith('/Downloads/Dashy/'), `outside the folder: ${p}`);
    for (const p of after) if (!p.startsWith('/Downloads/Dashy')) assert.ok(before.includes(p), `new top-level: ${p}`);
    assert.deepEqual(before.filter((p) => !after.includes(p)), []);
    assert.deepEqual(partsIn(r.dir), []);
  } finally { c.close(); await r.cleanup(); }
});

test('two sends of a.txt give a.txt and a (2).txt; a pre-existing file is never overwritten', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    fs.mkdirSync(r.dir, { recursive: true });
    fs.writeFileSync(join(r.dir, 'b.txt'), 'mine');
    for (const [name, body] of [['a.txt', 'one'], ['a.txt', 'two'], ['b.txt', 'three']]) {
      const id = await send(c, name, Buffer.from(body));
      await c.ok('file.end', { fileId: id });
    }
    assert.equal(fs.readFileSync(join(r.dir, 'a.txt'), 'utf8'), 'one');
    assert.equal(fs.readFileSync(join(r.dir, 'a (2).txt'), 'utf8'), 'two');
    assert.equal(fs.readFileSync(join(r.dir, 'b.txt'), 'utf8'), 'mine');
    assert.equal(fs.readFileSync(join(r.dir, 'b (2).txt'), 'utf8'), 'three');
  } finally { c.close(); await r.cleanup(); }
});

test('two phones upload the same name at the same time: both files land intact under different names', async () => {
  const r = await rig(); const [p1, p2] = [await r.connect(), await r.connect()];
  try {
    const d1 = randomBytes(3 * CHUNK + 5), d2 = randomBytes(2 * CHUNK + 9);
    const [i1, i2] = await Promise.all([send(p1, 'same.bin', d1), send(p2, 'same.bin', d2)]);
    assert.equal(partsIn(r.dir).length, 2, 'distinct part files');
    const [e1, e2] = await Promise.all([p1.ok('file.end', { fileId: i1 }), p2.ok('file.end', { fileId: i2 })]);
    assert.notEqual(e1.name, e2.name);
    assert.deepEqual([e1.name, e2.name].sort(), ['same (2).bin', 'same.bin']);
    assert.ok(fs.readFileSync(join(r.dir, e1.name)).equals(d1));
    assert.ok(fs.readFileSync(join(r.dir, e2.name)).equals(d2));
    assert.deepEqual(partsIn(r.dir), []);
  } finally { p1.close(); p2.close(); await r.cleanup(); }
});

test('file.list / file.read serve To phone byte-identical in chunks and refuse anything unlisted', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    assert.deepEqual(await c.ok('file.list'), []);
    const data = randomBytes(2 * CHUNK + 777);
    fs.writeFileSync(join(r.outDir, 'song.bin'), data);
    fs.writeFileSync(join(r.dir, 'in-dir-only.txt'), 'private');
    fs.writeFileSync(join(r.root, 'secret.txt'), 'secret');
    fs.mkdirSync(join(r.outDir, 'sub')); fs.writeFileSync(join(r.outDir, '.hidden'), 'h');
    const list = await c.ok('file.list');
    assert.deepEqual(list.map((f: any) => [f.name, f.size]), [['song.bin', data.length]]);
    const got: Buffer[] = [];
    for (let off = 0, eof = false; !eof; off += CHUNK) {
      const r1 = await c.ok('file.read', { name: 'song.bin', offset: off, length: CHUNK });
      assert.equal(r1.size, data.length);
      got.push(Buffer.from(r1.data, 'base64')); eof = r1.eof;
    }
    assert.equal(got.length, 3);
    assert.ok(Buffer.concat(got).equals(data));
    for (const name of ['..\\secret.txt', '../secret.txt', '..\\Dashy\\in-dir-only.txt', 'in-dir-only.txt', '.hidden', 'sub', 'missing.txt', 'C:\\Windows\\win.ini', '']) {
      const res = await c.call('file.read', { name, offset: 0, length: 10 });
      assert.deepEqual([name, res.ok, res.error], [name, false, name === '' ? 'Which file?' : MSG.notOut]);
    }
  } finally { c.close(); await r.cleanup(); }
});

test('a 2 GB size with 1 GB free is refused and leaves no part; a normal file still works', async () => {
  const r = await rig({ free: 1_000_000_000 }); const c = await r.connect();
  try {
    const res = await c.call('file.begin', { name: 'huge.bin', size: 2_147_483_648 });
    assert.deepEqual([res.ok, res.error], [false, MSG.space]);
    assert.deepEqual(fs.existsSync(r.dir) ? partsIn(r.dir) : [], []);
    const big = await c.call('file.begin', { name: 'huge.bin', size: 2_147_483_649 });
    assert.equal(big.error, MSG.large);
    const id = await send(c, 'ok.txt', Buffer.from('fits'));
    await c.ok('file.end', { fileId: id });
  } finally { c.close(); await r.cleanup(); }
});

test('cancel removes the part; an incomplete end reports and removes it', async () => {
  const r = await rig(); const c = await r.connect();
  try {
    const id = await send(c, 'c.bin', randomBytes(CHUNK * 2), 0, CHUNK);
    assert.equal(partsIn(r.dir).length, 1);
    assert.deepEqual(await c.ok('file.cancel', { fileId: id }), { saved: false });
    assert.deepEqual(partsIn(r.dir), []);
    const id2 = await send(c, 'd.bin', randomBytes(CHUNK * 2), 0, CHUNK);
    const e = await c.call('file.end', { fileId: id2 });
    assert.equal(e.error, MSG.incomplete);
    assert.deepEqual(partsIn(r.dir), []);
    assert.equal(fs.existsSync(join(r.dir, 'd.bin')), false);
  } finally { c.close(); await r.cleanup(); }
});
