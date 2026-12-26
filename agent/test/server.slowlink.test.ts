import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../src/server.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// N1: a healthy, pong-answering phone on a slow link must survive one huge reply (sent as paced fragments), intact and in order.
async function throttledPhone(port: number, rate: number) {
  const net = await import('node:net');
  const proxy = net.createServer((c) => {
    const u = net.connect({ port, host: '127.0.0.1' });
    c.pipe(u); u.pause(); u.on('error', () => {}); c.on('error', () => {});
    u.on('close', () => c.destroy()); c.on('close', () => u.destroy());
    const iv = setInterval(() => { const n = Math.min(rate / 20, u.readableLength); const b = n > 0 ? u.read(n) : u.read(0); if (b) c.write(b); }, 50);
    c.on('close', () => clearInterval(iv));
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()));
  return { port: (proxy.address() as any).port as number, stop: () => proxy.close() };
}
for (const [mb, rate] of [[10, 1_000_000], [13, 1_600_000]] as const) {
  test(`N1: a ${mb} MB reply at ${rate / 1e6} MB/s to a phone that answers pings is delivered intact, in order, and not terminated`, async () => {
    const { createHash } = await import('node:crypto');
    const big = Array.from({ length: mb * 1000 }, (_, i) => `${i % 10}`.repeat(1000)).join('');
    const hash = createHash('sha256').update(big).digest('hex');
    const s = await startServer({ port: 0, keys: keys('secret'), intervalMs: 300, heartbeat: { pingMs: 500, deadMs: 3000 }, dispatch: async () => big });
    const px = await throttledPhone(s.port, rate);
    const ws = new Phone(`ws://127.0.0.1:${px.port}`, 'secret', { maxPayload: 1e9 }); // answers pings by itself
    const seen: string[] = []; let got = '';
    ws.on('error', () => {});
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.type === 'result') { got = createHash('sha256').update(m.data).digest('hex'); seen.push('result'); } else if (m.type === 'stats' && got) seen.push('stats-after'); });
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
    await wait(500);
    ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'media.next', args: {} }));
    const t0 = Date.now();
    while (!got && Date.now() - t0 < 25_000) { assert.equal(s.phones(), 1, `still connected at ${Date.now() - t0} ms`); await wait(100); }
    assert.equal(got, hash, 'delivered intact');
    await wait(800);
    assert.equal(s.phones(), 1);
    assert.ok(seen.includes('stats-after'), 'stats flow again after the reply, in order');
    ws.terminate(); px.stop(); await s.close();
  });
}

test('queue cap: a stalled phone flooded with 16 MB replies is terminated by the 64 MB cap (not by liveness); another phone is unaffected', async () => {
  const s = await startServer({ port: 0, keys: keys('secret'), intervalMs: 1000, heartbeat: { pingMs: 1000, deadMs: 600_000 }, dispatch: async () => 'x'.repeat(16_000_000) });
  const login = async (autoPong: boolean) => {
    const ws = new Phone(`ws://127.0.0.1:${s.port}`, 'secret', { maxPayload: 1e9, autoPong });
    ws.on('error', () => {});
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
    await wait(150);
    return ws;
  };
  const good = await login(true), stalled = await login(false);
  assert.equal(s.phones(), 2);
  (stalled as any)._socket.pause();
  const rss0 = process.memoryUsage().rss;
  for (let i = 0; i < 100; i++) stalled.send(JSON.stringify({ type: 'cmd', id: i, cmd: 'media.next', args: {} }));
  const t0 = Date.now();
  while (s.phones() > 1 && Date.now() - t0 < 5000) await wait(50);
  assert.equal(s.phones(), 1, 'the stalled phone was terminated by the cap');
  assert.equal(good.readyState, WebSocket.OPEN, 'the other phone stays');
  await wait(300);
  assert.ok(process.memoryUsage().rss - rss0 < 1_000_000_000, 'queued replies are freed, not held');
  good.terminate(); stalled.terminate(); await s.close();
});
