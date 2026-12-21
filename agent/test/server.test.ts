import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../src/server.ts';
import { parseClientMsg } from '../src/protocol.ts';

const opts = { port: 0, token: 'secret', intervalMs: 20, helloTimeoutMs: 200 };

function open(port: number): Promise<{ ws: WebSocket; msgs: any[]; closed: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    ws.on('open', () => resolve({ ws, msgs, closed }));
    ws.on('error', reject);
  });
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('valid token receives ready then >=2 stats', async () => {
  const s = await startServer(opts);
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(150);
  assert.equal(c.msgs[0].type, 'ready');
  assert.ok(c.msgs.filter((m) => m.type === 'stats').length >= 2);
  c.ws.close(); await s.close();
});

test('wrong token: closed, no stats', async () => {
  const s = await startServer(opts);
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'nope' }));
  await c.closed;
  assert.equal(c.msgs.length, 0);
  await s.close();
});

test('no hello within timeout: closed', async () => {
  const s = await startServer(opts);
  const c = await open(s.port);
  await c.closed;
  await s.close();
});

test('garbage does not crash server; second client still served', async () => {
  const s = await startServer(opts);
  const bad = await open(s.port);
  bad.ws.send('{');
  bad.ws.send(Buffer.from([1, 2, 3]));
  bad.ws.send('x'.repeat(10000));
  const good = await open(s.port);
  good.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(150);
  assert.ok(good.msgs.some((m) => m.type === 'stats'));
  good.ws.close(); await s.close();
});

test('used port rejects with PORT_IN_USE', async () => {
  const s = await startServer(opts);
  await assert.rejects(startServer({ ...opts, port: s.port }), /PORT_IN_USE/);
  await s.close();
});

test('parseClientMsg', () => {
  assert.deepEqual(parseClientMsg('{"type":"hello","token":"a"}'), { type: 'hello', token: 'a' });
  assert.equal(parseClientMsg('{'), null);
  assert.equal(parseClientMsg('{"type":"x"}'), null);
  assert.equal(parseClientMsg('{"type":"hello","token":5}'), null);
});

test('ready carries the laptop name and version', async () => {
  const s = await startServer({ ...opts, info: { name: 'LAPTOP', version: '0.1.0' } });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(100);
  assert.deepEqual(c.msgs[0], { type: 'ready', name: 'LAPTOP', version: '0.1.0' });
  c.ws.close(); await s.close();
});

test('phones() counts logged-in phones only', async () => {
  const s = await startServer(opts);
  assert.equal(s.phones(), 0);
  const bad = await open(s.port);
  bad.ws.send(JSON.stringify({ type: 'hello', token: 'nope' }));
  await bad.closed;
  assert.equal(s.phones(), 0);
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(100);
  assert.equal(s.phones(), 1);
  c.ws.close(); await c.closed; await wait(50);
  assert.equal(s.phones(), 0);
  await s.close();
});

test('broadcast reaches every logged-in phone', async () => {
  const s = await startServer(opts);
  const a = await open(s.port); const b = await open(s.port); const idle = await open(s.port);
  for (const c of [a, b]) c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(100);
  s.broadcast({ type: 'clipDel', id: 77 });
  await wait(50);
  for (const c of [a, b]) assert.ok(c.msgs.some((m) => m.type === 'clipDel' && m.id === 77));
  assert.equal(idle.msgs.length, 0);
  a.ws.close(); b.ws.close(); idle.ws.close(); await s.close();
});
