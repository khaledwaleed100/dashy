import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { isLoopback, startServer } from '../src/server.ts';
import { initiate } from '../src/noise.ts';
import { helloFrame, prologue } from '../src/secure.ts';
import { keys, Phone, settings } from './client.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const url = (s: { port: number }) => `ws://127.0.0.1:${s.port}`;
const closed = (ws: WebSocket) => new Promise<{ code: number; reason: string }>((r) => ws.on('close', (code, reason) => r({ code, reason: String(reason) })));
const opened = (ws: WebSocket) => new Promise<void>((r) => ws.on('open', () => r()));

async function rig() {
  const config = settings('t'), ring = keys('t', config);
  let old = 0;
  const s = await startServer({ port: 0, keys: ring, intervalMs: 1000, onOldPhone: () => { old++; } });
  // sign in as an app and collect what the laptop says
  const join = async (id: string, psk: Buffer, hello: object = {}) => {
    const ws = new Phone(url(s), 't', { id, psk }), msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    const end = closed(ws);
    await Promise.race([opened(ws), end]);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'hello', ...hello }));
    await wait(100);
    return { ws, msgs, end };
  };
  return { s, config, ring, join, old: () => old };
}

test('an app from before is told to update', async () => {
  const r = await rig();
  const ws = new WebSocket(url(r.s));
  const end = closed(ws);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: 't' })));
  assert.deepEqual(await end, { code: 4001, reason: 'update' });
  assert.equal(r.old(), 1);
  assert.equal(r.s.phones(), 0);
  await r.s.close();
});

test('a wrong key or an unknown phone is refused', async () => {
  const r = await rig();
  for (const [id, psk] of [['pair', Buffer.alloc(32, 9)], ['0123456789ab', Buffer.alloc(32, 9)]] as const) {
    const c = await r.join(id, psk);
    assert.deepEqual(await c.end, { code: 1008, reason: 'unauthorized' });
    assert.equal(c.msgs.length, 0);
  }
  await r.s.close();
});

test("the key for this computer is for this computer only", () => {
  for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.ok(isLoopback(a));
  for (const a of ['192.168.1.9', '::ffff:192.168.1.9', '10.0.0.1', undefined]) assert.ok(!isLoopback(a));
});

test('a copy of a first frame gets an answer it cannot use, and never signs in', async () => {
  const r = await rig();
  const frame = helloFrame('pair', initiate(r.ring.psk('pair')!, { prologue: prologue('pair') }).message);
  for (let i = 0; i < 2; i++) {
    const ws = new WebSocket(url(r.s));
    await opened(ws);
    ws.send(frame);
    await new Promise((done) => ws.once('message', done));
    assert.equal(r.s.phones(), 0);
    const end = closed(ws);
    ws.send(Buffer.from('a record the copier cannot seal'));
    assert.equal((await end).code, 1008);
  }
  await r.s.close();
});

test('the QR code lets a phone in once: it gets its own key, and using it retires the QR secret', async () => {
  const r = await rig();
  const qr = r.ring.psk('pair')!;
  const first = await r.join('pair', qr, { can: ['key'] });
  const key = first.msgs.find((m) => m.type === 'key');
  assert.ok(key);
  assert.equal(first.msgs[0].type, 'ready');
  first.ws.close();
  const own = await r.join(key.id, Buffer.from(key.key, 'hex'), { can: ['key'] });
  assert.equal(own.msgs[0].type, 'ready');
  assert.ok(!own.msgs.some((m) => m.type === 'key'));
  const again = await r.join('pair', qr, { can: ['key'] });
  assert.equal((await again.end).code, 1008);
  own.ws.close();
  await r.s.close();
});

test('the QR code still works if the connection dropped before the phone used its key', async () => {
  const r = await rig();
  const qr = r.ring.psk('pair')!;
  (await r.join('pair', qr, { can: ['key'] })).ws.terminate();
  const second = await r.join('pair', qr, { can: ['key'] });
  assert.ok(second.msgs.some((m) => m.type === 'key'));
  second.ws.close();
  await r.s.close();
});

test('a test of the code (no "key") makes no phone', async () => {
  const r = await rig();
  const probe = await r.join('pair', r.ring.psk('pair')!);
  assert.equal(probe.msgs[0].type, 'ready');
  assert.equal(r.config.phones.length, 0);
  probe.ws.close();
  await r.s.close();
});

test('what goes over the wire cannot be read', async () => {
  const r = await rig();
  const seen: Buffer[] = [];
  const ws = new Phone(url(r.s), 't');
  const plain = ws.emit.bind(ws);
  ws.emit = ((e: string, ...a: any[]) => { if (e === 'message' && a[1] !== false) seen.push(Buffer.from(a[0])); return plain(e, ...a); }) as typeof ws.emit;
  await opened(ws);
  ws.send(JSON.stringify({ type: 'hello' }));
  await wait(150);
  assert.ok(seen.length >= 2);
  assert.ok(!Buffer.concat(seen).toString('latin1').includes('ready'));
  ws.close();
  await r.s.close();
});
