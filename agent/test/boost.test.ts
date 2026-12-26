import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import { boostScript, parseBoost } from '../src/boost.ts';
import { startServer } from '../src/server.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import WebSocket from 'ws';

test('boost script trims working sets, skips this agent, prints JSON', () => {
  const s = boostScript(4321);
  assert.match(s, /EmptyWorkingSet/);
  assert.match(s, /4321/);
  assert.match(s, /ConvertTo-Json/);
});

test('parseBoost reads the last JSON line; anything else is a clear error', () => {
  assert.deepEqual(parseBoost('warning text\r\n{"freed":123456}\r\n'), { freed: 123456 });
  assert.deepEqual(parseBoost('{"freed":-5}'), { freed: 0 });
  assert.throws(() => parseBoost('boom'), /no result/);
  assert.throws(() => parseBoost(''), /no result/);
});

const open = (port: number) => new Promise<{ ws: WebSocket; msgs: any[] }>((resolve) => {
  const ws = new Phone(`ws://127.0.0.1:${port}`, 't'); const msgs: any[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token: 't' })); resolve({ ws, msgs }); });
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('server: slow commands (boost) get a longer deadline than ordinary ones', async () => {
  const slow = { ...fakeControls(), setVolume: async () => { await wait(400); }, boost: async () => { await wait(400); return { freed: 7 }; } };
  const s = await startServer({ port: 0, keys: keys('t'), intervalMs: 1000, timeouts: { normalMs: 150, slowMs: 3000 }, dispatch: createDispatcher(slow) });
  try {
    const c = await open(s.port);
    await wait(100);
    c.ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'volume.set', args: { level: 5 } }));
    c.ws.send(JSON.stringify({ type: 'cmd', id: 2, cmd: 'pc.boost' }));
    await wait(900);
    const r = (id: number) => c.msgs.find((m) => m.type === 'result' && m.id === id);
    assert.equal(r(1).ok, false); assert.match(r(1).error, /too long/);
    assert.deepEqual([r(2).ok, r(2).data], [true, { freed: 7 }]);
    c.ws.close();
  } finally { await s.close(); }
});
