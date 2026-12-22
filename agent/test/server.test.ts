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

// --- per-command timeouts ---
async function cmdResult(s: { port: number }, cmd: string): Promise<any> {
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  c.ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd, args: cmd === 'yt.setBrowser' ? { id: 'chrome' } : undefined }));
  for (let i = 0; i < 100 && !c.msgs.some((m) => m.type === 'result'); i++) await wait(10);
  c.ws.close();
  return c.msgs.find((m) => m.type === 'result');
}
for (const cmd of ['yt.setBrowser', 'yt.signin', 'clip.get']) {
  test(`${cmd} gets its own timeout: slower than the normal one succeeds, beyond its own limit is cut off`, async () => {
    const timeouts = { normalMs: 50, slowMs: 400, perCommandMs: { 'yt.setBrowser': 300, 'yt.signin': 300, 'clip.get': 300 } };
    const slow = await startServer({ ...opts, timeouts, dispatch: async () => { await wait(150); return 'done'; } });
    const okR = await cmdResult(slow, cmd);
    assert.deepEqual([okR.ok, okR.data], [true, 'done']);
    await slow.close();
    const stuck = await startServer({ ...opts, timeouts, dispatch: async () => { await wait(700); return 'late'; } });
    const bad = await cmdResult(stuck, cmd);
    assert.equal(bad.ok, false);
    assert.match(bad.error, /took too long/);
    await stuck.close();
  });
}

test('an ordinary command is still cut off at the normal timeout', async () => {
  const s = await startServer({ ...opts, timeouts: { normalMs: 50 }, dispatch: async () => { await wait(200); return 1; } });
  const r = await cmdResult(s, 'pc.lock');
  assert.match(r.error, /took too long/);
  await s.close();
});

test('COMMAND_TIMEOUTS_MS pins apps.list, apps.icons and apps.open to 15000, with the earlier limits unchanged', async () => {
  const { COMMAND_TIMEOUTS_MS } = await import('../src/server.ts');
  assert.deepEqual(COMMAND_TIMEOUTS_MS, { 'yt.setBrowser': 12_000, 'yt.signin': 15_000, 'clip.get': 25_000, 'apps.list': 15_000, 'apps.icons': 15_000, 'apps.open': 15_000 });
});

for (const cmd of ['apps.list', 'apps.icons']) {
  test(`server: ${cmd} gets its own limit while another command keeps the normal one (slow dispatch, small injected limits)`, async () => {
    const timeouts = { normalMs: 50, perCommandMs: { 'apps.list': 300, 'apps.icons': 300 } };
    const slow = await startServer({ ...opts, timeouts, dispatch: async () => { await wait(150); return 'done'; } });
    const okR = await cmdResult(slow, cmd);
    assert.deepEqual([okR.ok, okR.data], [true, 'done']);
    assert.match((await cmdResult(slow, 'pc.lock')).error, /took too long/); // 150 ms > normal 50 ms
    await slow.close();
    const stuck = await startServer({ ...opts, timeouts, dispatch: async () => { await wait(700); return 'late'; } });
    const bad = await cmdResult(stuck, cmd);
    assert.equal(bad.ok, false);
    assert.match(bad.error, /took too long/);
    await stuck.close();
  });
}

// --- starting a second agent must not wipe the running agent's picture files ---
function countingFiles() {
  let cleared = 0;
  const files: any = { clearAll: async () => { cleared++; }, size: async () => 0, read: async () => Buffer.alloc(0), write: async () => 'x', remove: async () => {} };
  return { files, cleared: () => cleared };
}
test('a second agent on a used port is refused and leaves the running one\'s picture files alone', async () => {
  const first = countingFiles();
  const s = await startServer({ ...opts, clipFiles: first.files });
  assert.equal(first.cleared(), 1);
  const second = countingFiles();
  await assert.rejects(startServer({ ...opts, port: s.port, clipFiles: second.files }), /PORT_IN_USE/);
  assert.equal(second.cleared(), 0);
  await s.close();
});

test('apps.open gets the 15 s agent limit (the phone waits 20 s)', async () => {
  const { COMMAND_TIMEOUTS_MS } = await import('../src/server.ts');
  assert.equal(COMMAND_TIMEOUTS_MS['apps.open'], 15_000);
  assert.equal(COMMAND_TIMEOUTS_MS['apps.icons'], 15_000);
});
