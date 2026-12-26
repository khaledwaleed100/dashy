import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { COMMAND_TIMEOUTS_MS, startServer } from '../src/server.ts';
import { parseClientMsg } from '../src/protocol.ts';

const opts = { port: 0, keys: keys('secret'), intervalMs: 20, helloTimeoutMs: 200 };

function open(port: number, token = 'secret'): Promise<{ ws: WebSocket; msgs: any[]; closed: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const ws = new Phone(`ws://127.0.0.1:${port}`, token);
    const msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    ws.on('open', () => resolve({ ws, msgs, closed }));
    ws.on('close', () => resolve({ ws, msgs, closed })); // refused at the handshake
    ws.on('error', reject);
  });
}
function openMute(port: number, token = 'secret'): ReturnType<typeof open> { // a phone whose Wi-Fi died: it never answers a ping
  return new Promise((resolve, reject) => {
    const ws = new Phone(`ws://127.0.0.1:${port}`, token, { autoPong: false });
    const msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    ws.on('open', () => resolve({ ws, msgs, closed }));
    ws.on('close', () => resolve({ ws, msgs, closed })); // refused at the handshake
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
  const c = await open(s.port, 'nope');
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
  assert.deepEqual(parseClientMsg('{"type":"hello","token":"a"}'), { type: 'hello' });
  assert.equal(parseClientMsg('{'), null);
  assert.equal(parseClientMsg('{"type":"x"}'), null);
  assert.equal(parseClientMsg('{"type":5}'), null);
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
  const bad = await open(s.port, 'nope');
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

test('COMMAND_TIMEOUTS_MS pins apps.* to 15000 and screen.list / screen.peek to 10000, tasks.info to 36000 and tasks.scan to 130000, with the earlier limits unchanged', async () => {
  const { COMMAND_TIMEOUTS_MS } = await import('../src/server.ts');
  assert.deepEqual(COMMAND_TIMEOUTS_MS, { 'yt.setBrowser': 12_000, 'yt.signin': 15_000, 'clip.get': 25_000, 'apps.list': 15_000, 'apps.icons': 15_000, 'apps.open': 15_000, 'screen.list': 10_000, 'screen.peek': 10_000, 'link.open': 12_000, 'tasks.info': 36_000, 'tasks.scan': 130_000 });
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

// ---- remote input fast path ----
import { createInput, fakeInputSink, loggingSink } from '../src/input.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function inputRig(now?: () => number, extra: Partial<Parameters<typeof startServer>[0]> = {}, autoPong = true) {
  const sink = fakeInputSink();
  const input = createInput({ sink, now });
  const s = await startServer({ ...opts, helloTimeoutMs: 2000, input, ...extra });
  const login = async () => { const c = autoPong ? await open(s.port) : await openMute(s.port); c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' })); await wait(60); return c; };
  return { sink, s, login };
}
const calls = (sink: ReturnType<typeof fakeInputSink>, k: string) => sink.log.filter((l) => (l as unknown[])[0] === k) as any[][];
const cmd = (c: { ws: WebSocket }, id: number, name: string, args?: object) => c.ws.send(JSON.stringify({ type: 'cmd', id, cmd: name, args }));

test('parseClientMsg: in shapes only', () => {
  assert.deepEqual(parseClientMsg('{"type":"in","k":"move","dx":1,"dy":2}'), { type: 'in', k: 'move', dx: 1, dy: 2 });
  assert.deepEqual(parseClientMsg('{"type":"in","k":"btn","b":"left","down":true}'), { type: 'in', k: 'btn', b: 'left', down: true });
  assert.equal(parseClientMsg('{"type":"in","k":"btn","b":"middle","down":true}'), null);
  assert.equal(parseClientMsg('{"type":"in","k":"move","dx":1}'), null);
  assert.equal(parseClientMsg('{"type":"in","k":"zap"}'), null);
});

test('in before hello: ignored and closed as unauthorized', async () => {
  const { sink, s } = await inputRig();
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 5, dy: 5 }));
  await c.closed;
  assert.equal(sink.log.length, 0);
  await s.close();
});

test('pre-login in larger than 4 KB is still refused by the size limit', async () => {
  const { sink, s } = await inputRig();
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1, pad: 'x'.repeat(5000) }));
  await c.closed;
  assert.equal(sink.log.length, 0);
  await s.close();
});

test('600 moves are conserved (no loss, no invention)', async () => {
  let t = 0;
  const { sink, s, login } = await inputRig(() => (t += 10)); // 100 per second: under the flood cap
  const c = await login();
  for (let i = 0; i < 600; i++) c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 2 }));
  await wait(300);
  const m = calls(sink, 'move');
  assert.ok(m.length <= 600);
  assert.equal(m.reduce((a, x) => a + x[1], 0), 600);
  assert.equal(m.reduce((a, x) => a + x[2], 0), 1200);
  c.ws.close(); await s.close();
});

test('garbage from an authed socket never closes it or reaches the sink', async () => {
  const { sink, s, login } = await inputRig();
  const c = await login();
  for (const m of ['{', '[]', 'null', '{"type":"in"}', '{"type":"in","k":"move","dx":"1","dy":2}', '{"type":"in","k":"move","dx":null,"dy":2}', '{"type":"in","k":"move","dx":{"a":1},"dy":2}', '{"type":"in","k":"btn","b":"left","down":"yes"}', '{"type":"in","k":"btn","b":{},"down":true}', JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1, pad: 'x'.repeat(5000) }) ]) c.ws.send(m);
  c.ws.send(Buffer.from([1, 2, 3]));
  c.ws.send('{"type":"in","k":"move","dx":1e999,"dy":1}');
  c.ws.send('{"type":"in","k":"move","dx":99999999,"dy":-99999999}');
  await wait(150);
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  assert.deepEqual(sink.log, [['move', 1000, -1000]]); // every bad message was dropped; only the clamped one got through
  assert.ok(c.msgs.some((m) => m.type === 'stats')); // still served
  c.ws.close(); await s.close();
});

test('typed text arrives complete and in order while 2000 moves stream', async () => {
  let t2 = 0;
  const r = await inputRig(() => (t2 += 4)); // 250 per second
  const c = await r.login();
  const words = Array.from({ length: 40 }, (_, i) => `w${i}-مرحبا😀`);
  let id = 1;
  for (let i = 0; i < 2000; i++) {
    c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1 }));
    if (i % 50 === 0 && i / 50 < words.length) cmd(c, id++, 'input.text', { text: words[i / 50] });
  }
  await wait(500);
  assert.deepEqual(calls(r.sink, 'text').map((x) => x[1]), words);
  assert.equal(c.msgs.filter((m) => m.type === 'result' && m.ok).length, words.length);
  assert.equal(calls(r.sink, 'move').reduce((a, x) => a + x[1], 0), 2000);
  c.ws.close(); await r.s.close();
});

test('last phone leaving releases; one of two leaving holding nothing does not', async () => {
  const { sink, s, login } = await inputRig();
  const a = await login(), b = await login();
  b.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await wait(50);
  a.ws.close(); await a.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 0, 'a held nothing');
  b.ws.close(); await b.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 1);
  assert.deepEqual(calls(sink, 'button')[0].slice(1), ['left', true]);
  await s.close();
});

test('C1: a socket that holds a button releases when it closes even though another phone is still connected', async () => {
  const { sink, s, login } = await inputRig();
  const a = await login(), b = await login();
  a.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await wait(50);
  a.ws.close(); await a.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 1);
  assert.equal(b.ws.readyState, WebSocket.OPEN);
  await s.close();
});

test('C1: a button that was let go again is not held: that socket leaving does not release while another remains', async () => {
  const { sink, s, login } = await inputRig();
  const a = await login(), b = await login();
  for (const down of [true, false]) a.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'right', down }));
  await wait(50);
  a.ws.close(); await a.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 0);
  b.ws.close(); await b.closed; await s.close();
});

test('C1: the phone reconnects before the old socket has closed: the old socket dying later still releases', async () => {
  const { sink, s, login } = await inputRig();
  const old = await login();
  old.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await wait(50);
  const fresh = await login(); // same phone, new connection; the old one is half-dead and has not closed yet
  assert.equal(calls(sink, 'releaseAll').length, 0);
  old.ws.terminate(); await old.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 1, 'the button the dead socket held is released');
  assert.equal(fresh.ws.readyState, WebSocket.OPEN);
  fresh.ws.close(); await s.close();
});

test('C1: heartbeat: a socket that never answers pings is terminated within the limit and its button is released; a live one stays', async () => {
  const hb = { heartbeat: { pingMs: 30, deadMs: 150 } };
  const r = await inputRig(undefined, hb, false);
  const dead = await r.login(), live = await open(r.s.port);
  live.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  dead.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await wait(60);
  await Promise.race([dead.closed, wait(1500)]);
  assert.equal(dead.ws.readyState, WebSocket.CLOSED, 'the silent socket was dropped');
  await wait(50);
  assert.equal(calls(r.sink, 'releaseAll').length, 1);
  assert.equal(live.ws.readyState, WebSocket.OPEN, 'a socket that answers pings stays');
  live.ws.close(); await r.s.close();
});

test('C1: heartbeat: an answering socket is never dropped over several limits; close() stops the timer', async () => {
  const r = await inputRig(undefined, { heartbeat: { pingMs: 20, deadMs: 80 } });
  const c = await r.login();
  await wait(400);
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  await r.s.close();
  await Promise.race([c.closed, wait(1000)]);
  assert.equal(c.ws.readyState, WebSocket.CLOSED);
});

test('I1 (server): a button-up is delivered after 320 moves in one second', async () => {
  const { sink, s, login } = await inputRig(() => 5_000);
  const c = await login();
  c.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  for (let i = 0; i < 320; i++) c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 0 }));
  c.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: false }));
  await wait(300);
  assert.deepEqual(calls(sink, 'button').map((x) => x.slice(1)), [['left', true], ['left', false]]);
  c.ws.close(); await s.close();
});

test('an unauthorised socket closing does not release', async () => {
  const { sink, s } = await inputRig();
  const c = await open(s.port);
  c.ws.close(); await c.closed; await wait(50);
  assert.equal(calls(sink, 'releaseAll').length, 0);
  await s.close();
});

test('flood cap drops excess in messages but never input.text', async () => {
  const { sink, s, login } = await inputRig(() => 5_000); // frozen clock: one second
  const c = await login();
  for (let i = 0; i < 400; i++) c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 0 }));
  for (let i = 0; i < 5; i++) cmd(c, i + 1, 'input.text', { text: 'ok' + i });
  await wait(300);
  assert.equal(calls(sink, 'move').length, 300);
  assert.deepEqual(calls(sink, 'text').map((x) => x[1]), ['ok0', 'ok1', 'ok2', 'ok3', 'ok4']);
  c.ws.close(); await s.close();
});

test('input commands without a hub reply with the not-available message', async () => {
  const s = await startServer({ ...opts, helloTimeoutMs: 2000 });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' })); await wait(50);
  cmd(c, 1, 'input.release'); c.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1 }));
  await wait(100);
  assert.equal(c.msgs.find((m) => m.type === 'result').error, "Remote input isn't available on this laptop.");
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  c.ws.close(); await s.close();
});

test('loggingSink appends one JSON line per call and survives an unwritable file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-in-'));
  const f = join(dir, 'log.jsonl');
  const sink = loggingSink(fakeInputSink(), f);
  sink.move(1, 2); sink.scroll(0, -3); sink.button('left', true);
  await sink.key('a', ['ctrl']); await sink.text('hi'); await sink.releaseAll();
  assert.deepEqual(readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [['move', 1, 2], ['scroll', 0, -3], ['button', 'left', true], ['key', 'a', ['ctrl']], ['text', 'hi'], ['releaseAll']]);
  rmSync(dir, { recursive: true });
  const bad = loggingSink(fakeInputSink(), join(dir, 'nope', 'x.log'));
  bad.move(1, 1); await bad.releaseAll(); // no throw
});

test('flood cap is per socket: A flooding does not starve B', async () => {
  const { sink, s, login } = await inputRig(() => 5_000);
  const a = await login(), b = await login();
  for (let i = 0; i < 400; i++) a.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 0 }));
  for (let i = 0; i < 400; i++) b.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 0, dy: 1 }));
  await wait(300);
  const m = calls(sink, 'move');
  assert.equal(m.filter((x) => x[1] === 1).length, 300);
  assert.equal(m.filter((x) => x[2] === 1).length, 300);
  a.ws.close(); b.ws.close(); await s.close();
});

test('a throwing releaseAll never crashes the server', async () => {
  const sink = { ...fakeInputSink(), releaseAll: () => { throw new Error('boom'); } };
  const input = createInput({ sink });
  const s = await startServer({ ...opts, helloTimeoutMs: 2000, input });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' })); await wait(60);
  c.ws.close(); await c.closed; await wait(50);
  const d = await open(s.port);
  d.ws.send(JSON.stringify({ type: 'hello', token: 'secret' })); await wait(100);
  assert.equal(d.msgs[0].type, 'ready');
  d.ws.close(); await s.close();
});

test('release on server.close() and on a terminated socket', async () => {
  const r = await inputRig();
  const c = await r.login();
  (c.ws as any)._socket.destroy(); // abrupt drop
  await wait(100);
  assert.equal(calls(r.sink, 'releaseAll').length, 1);
  const c2 = await r.login();
  await r.s.close();
  await wait(50);
  assert.equal(calls(r.sink, 'releaseAll').length, 2);
  void c2;
});

test('loggingSink truncates a stale log at start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-in-'));
  const f = join(dir, 'log.jsonl');
  loggingSink(fakeInputSink(), f).move(1, 1);
  loggingSink(fakeInputSink(), f);
  assert.equal(readFileSync(f, 'utf8'), '');
  rmSync(dir, { recursive: true });
});

// --- screen.peek has its own 10 s limit and never blocks other commands (real server, injected slow source, small limits) ---
test('server: a slow screen.peek is not cut off at the normal limit, is cut off at its own, and volume.set is answered at once meanwhile', async () => {
  const { createScreen } = await import('../src/screen.ts');
  const { createDispatcher, fakeControls } = await import('../src/controls.ts');
  const { COMMAND_TIMEOUTS_MS } = await import('../src/server.ts');
  assert.equal(COMMAND_TIMEOUTS_MS['screen.peek'], 10_000, 'the real limits the scaled test below stands in for');
  // Scaled to 1/10 so the test is quick: normal 5 s -> 500 ms, peek 10 s -> 1000 ms, a 6 s capture -> 600 ms, an 11 s one -> 1100 ms.
  const sourceTaking = (ms: number) => ({
    list: async () => [{ id: 0, name: 'Screen 1', w: 10, h: 10, primary: true }],
    peek: async () => { await wait(ms); return { jpeg: 'data:image/jpeg;base64,AAAA', w: 10, h: 10 }; },
  });
  const timeouts = { normalMs: 500, perCommandMs: { 'screen.peek': 1000, 'screen.list': 1000 } };
  const make = (ms: number) => startServer({ ...opts, timeouts, dispatchFor: () => createDispatcher(fakeControls(), { screen: createScreen({ source: sourceTaking(ms) }) }) });
  const send = async (s: { port: number }, cmd: string, args?: unknown) => {
    const c = await open(s.port);
    c.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
    return { c, start: Date.now(), ask: (id: number, cmd: string, args?: unknown) => { c.ws.send(JSON.stringify({ type: 'cmd', id, cmd, args })); return (async () => { for (let i = 0; i < 400 && !c.msgs.some((m) => m.type === 'result' && m.id === id); i++) await wait(10); return { r: c.msgs.find((m) => m.type === 'result' && m.id === id), at: Date.now() }; })(); } };
  };
  const ok = await make(600);
  const p = await send(ok, 'screen.peek');
  const slow = p.ask(1, 'screen.peek');
  await wait(50);
  const t0 = Date.now();
  const vol = await p.ask(2, 'volume.set', { level: 30 });
  assert.equal(vol.r.ok, true);
  assert.ok(vol.at - t0 < 200, `volume.set answered at once (${vol.at - t0} ms)`);
  assert.equal(p.c.msgs.some((m) => m.type === 'result' && m.id === 1), false, 'the peek is still running');
  const peeked = await slow;
  assert.equal(peeked.r.ok, true, 'a 6 s (scaled) capture is NOT cut off at the normal 5 s');
  assert.ok(peeked.at - p.start >= 550);
  p.c.ws.close(); await ok.close();

  const stuck = await make(3000);
  const q = await send(stuck, 'screen.peek');
  const cut = await q.ask(1, 'screen.peek');
  assert.equal(cut.r.ok, false);
  assert.match(cut.r.error, /took too long/);
  assert.ok(cut.at - q.start >= 950, `not cut before its own limit (${cut.at - q.start} ms)`);
  q.c.ws.close(); await stuck.close();
});

// C1 (fix): a phone that stops reading during a big reply is dropped even though our own pings/stats keep queueing.
async function stallRig(mode: 'stall' | 'idle' | 'slow', size: number, rate = 0) {
  const frame = mode === 'slow' ? 350_000 : size; // slow: many 350 KB frames one after another
  const s = await startServer({ port: 0, keys: keys('secret'), intervalMs: 100, heartbeat: { pingMs: 200, deadMs: 1500 }, dispatch: async () => 'x'.repeat(frame) });
  const ws = new Phone(`ws://127.0.0.1:${s.port}`, 'secret', { maxPayload: 1e9, autoPong: false });
  ws.on('error', () => {});
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
  await wait(150);
  const sock = (ws as any)._socket;
  if (mode !== 'idle') ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'media.next', args: {} }));
  sock.pause();
  let timer: NodeJS.Timeout | undefined;
  if (mode === 'slow') {
    const more = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'cmd', id: 2, cmd: 'media.next', args: {} })); }, 50);
    ws.on('close', () => clearInterval(more)); sock.removeAllListeners('data'); timer = setInterval(() => { sock.read(Math.min(rate / 10, sock.readableLength) || undefined); }, 100); }
  return { s, ws, stop: () => { if (timer) clearInterval(timer); ws.terminate(); } };
}
test('C1: a stalled reader (8 MB reply, stats and pings queued behind it) is terminated; an idle dead peer too', async () => {
  for (const mode of ['stall', 'idle'] as const) {
    const r = await stallRig(mode, 8_000_000);
    const t0 = Date.now();
    while (r.s.phones() > 0 && Date.now() - t0 < 6000) await wait(50);
    assert.equal(r.s.phones(), 0, `${mode} dropped`);
    assert.ok(Date.now() - t0 < 5000, `${mode} within the limit`);
    r.stop(); await r.s.close();
  }
});
test('C1: a slow-but-moving reader (~300 KB/s, 350 KB frames) stays connected', async () => {
  const r = await stallRig('slow', 0, 300_000);
  await wait(5000);
  assert.equal(r.s.phones(), 1);
  r.stop(); await r.s.close();
});

test('server: with only the normal limit injected, the real COMMAND_TIMEOUTS_MS table still applies to screen.* (a 150 ms peek succeeds where a normal command is cut at 50 ms)', async () => {
  const { createScreen } = await import('../src/screen.ts');
  const { createDispatcher, fakeControls } = await import('../src/controls.ts');
  const source = {
    list: async () => [{ id: 0, name: 'Screen 1', w: 10, h: 10, primary: true }],
    peek: async () => { await wait(150); return { jpeg: 'data:image/jpeg;base64,AAAA', w: 10, h: 10 }; },
  };
  const s = await startServer({ ...opts, timeouts: { normalMs: 50 }, dispatchFor: () => createDispatcher(fakeControls(), { screen: createScreen({ source }) }) });
  const r = await cmdResult(s, 'screen.peek');
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.w, 10);
  await s.close();
  const slowDispatch = await startServer({ ...opts, timeouts: { normalMs: 50 }, dispatch: async () => { await wait(150); return 1; } });
  assert.match((await cmdResult(slowDispatch, 'pc.lock')).error, /took too long/);
  await slowDispatch.close();
});

test('link.open waits longer than the opener (10 s), and less than the phone does (15 s)', () => {
  assert.ok(COMMAND_TIMEOUTS_MS['link.open']! > 10_000 && COMMAND_TIMEOUTS_MS['link.open']! < 15_000);
});
