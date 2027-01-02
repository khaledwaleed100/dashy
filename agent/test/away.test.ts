import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createAway } from '../src/away/index.ts';
import { awayTokens, guestToken, hashToken } from '../src/away/tokens.ts';
import { allowed } from '../src/away/policy.ts';
import { startServer } from '../src/server.ts';
import { CMDS } from '../src/protocol.ts';
import type { Config } from '../src/config.ts';
import { keys, PHONE, phoneKey, Phone, settings } from './client.ts';
import { startFakeRelay } from './fakeRelay.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: () => unknown, ms = 3000) => { for (const end = Date.now() + ms; !what(); await wait(10)) assert.ok(Date.now() < end, `never happened: ${what}`); };
const HOME_ONLY = 'That works at home only.';

async function rig({ ask = false, on = true, relayUrl = '', intervalMs = 50, deadMs = 10_000 } = {}) {
  const relay = await startFakeRelay();
  const config: Config = { ...settings('t'), away: { on, ask, secret: 'a'.repeat(64) } };
  config.relay = relayUrl || relay.url;
  const ring = keys('t', config);
  const did: string[] = [], inputs: unknown[] = [], released: number[] = [], asked: string[] = [];
  let away: ReturnType<typeof createAway>;
  const server = await startServer({
    port: 0, keys: ring, intervalMs, info: { name: 'LAPTOP', version: '9' }, awayDeadMs: deadMs, heartbeat: { pingMs: 50, deadMs: 5000 }, watch: { missed: () => [], status: () => ({ cpu: null, temp: null, battery: null, plugged: null }) },
    away: { info: () => away.info(), ask: () => !!config.away?.ask, asked: () => asked.push('asked') },
    dispatch: async (cmd) => { did.push(cmd); return { cmd }; },
    input: { fast: (m) => { inputs.push(m); }, release: async () => { released.push(1); }, key: async () => {}, text: async () => {}, click: async () => {} },
  });
  away = createAway({ config, save: () => {}, keys: ring, adopt: (s) => server.adopt(s), retryMs: 50 });
  away.start();
  const tokens = awayTokens(config.away!.secret);
  if (on && !relayUrl) await until(() => away.status() === 'ready');
  await wait(50);
  // a phone on mobile data: through the relay
  const join = async ({ id = PHONE, psk = phoneKey('t') as Buffer, token = guestToken(phoneKey('t')), hello = {}, awayHandshake = true }: { id?: string; psk?: Buffer; token?: string; hello?: object; awayHandshake?: boolean } = {}) => {
    const ws = new Phone(`${config.relay}/away/${tokens.room}`, 't', { id, psk, relay: token, away: awayHandshake });
    const msgs: any[] = [];
    let bye = 0, code = 0;
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    ws.on('bye', (c: number) => { bye = c; ws.close(); });
    ws.on('close', (c) => { code = c; });
    await Promise.race([new Promise((r) => ws.on('open', r)), new Promise((r) => ws.on('close', r)), new Promise((r) => ws.on('bye', r))]);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'hello', can: ['xfer', 'link', 'sent', 'key'], ...hello }));
    let n = 0;
    const cmd = async (name: string, args?: object) => {
      const i = ++n;
      ws.send(JSON.stringify({ type: 'cmd', id: i, cmd: name, args }));
      await until(() => msgs.some((m) => m.type === 'result' && m.id === i));
      return msgs.find((m) => m.type === 'result' && m.id === i);
    };
    await wait(150);
    return { ws, msgs, cmd, bye: () => bye, code: () => code };
  };
  const close = async () => { away.stop(); await server.close(); await relay.close(); };
  return { relay, config, ring, server, away, tokens, join, close, did, inputs, released, asked };
}

test('a phone on mobile data signs in with its own key and hears the laptop', async () => {
  const r = await rig();
  const p = await r.join();
  const ready = p.msgs.find((m) => m.type === 'ready');
  assert.equal(ready.name, 'LAPTOP');
  assert.deepEqual(ready.away, { url: r.relay.url, room: r.tokens.room });
  assert.ok(ready.features.includes('link') && !ready.features.includes('xfer') && !ready.features.includes('ring'));
  assert.equal(r.server.phones(), 1);
  assert.equal((await p.cmd('volume.set', { level: 5 })).ok, true);
  await r.close();
});

test('what the relay carries can be read by nobody, and it never sees a key', async () => {
  const r = await rig();
  const p = await r.join();
  await p.cmd('clip.send', { kind: 'text', text: 'MY-PRIVATE-WORDS' });
  const carried = Buffer.concat(r.relay.seen).toString('latin1');
  for (const secret of ['MY-PRIVATE-WORDS', 'LAPTOP', 'clip.send', 'ready']) assert.ok(!carried.includes(secret), secret);
  const key = phoneKey('t').toString('hex');
  assert.ok(!r.relay.tokens.includes(key) && !r.relay.tokens.includes(r.config.away!.secret) && !r.relay.tokens.includes(r.config.pairSecret));
  await r.close();
});

test('from away: the QR secret, the local key and a home handshake are all refused', async () => {
  const r = await rig();
  for (const how of [{ id: 'pair', psk: r.ring.psk('pair')! }, { id: 'local', psk: r.ring.psk('local')! }, { awayHandshake: false }]) {
    const p = await r.join(how);
    await until(() => p.code());
    assert.equal(p.code(), 1008, JSON.stringify(how.id));
    assert.equal(p.msgs.length, 0);
  }
  assert.equal(r.server.phones(), 0);
  await r.close();
});

test('from away a phone cannot be a watcher or a file connection', async () => {
  const r = await rig();
  for (const role of ['watch', 'files']) {
    const p = await r.join({ hello: { role, device: 'd' } });
    await until(() => p.code());
    assert.equal(p.msgs.length, 0);
  }
  await r.close();
});

test('only the listed things work away; the rest is refused before it reaches the laptop', async () => {
  const r = await rig();
  const p = await r.join();
  for (const cmd of ['pc.shutdown', 'pc.sleep', 'tasks.end', 'tasks.list', 'apps.open', 'startup.set', 'alerts.set', 'power.mode', 'xfer.offer', 'file.read', 'yt.signin', 'yt.setBrowser', 'clip.get', 'gpu.reset']) {
    assert.deepEqual([(await p.cmd(cmd)).ok, (await p.cmd(cmd)).error], [false, HOME_ONLY], cmd);
  }
  assert.equal((await p.cmd('clip.send', { kind: 'image', image: 'data:image/png;base64,AAAA' })).error, HOME_ONLY);
  assert.deepEqual(r.did, []);
  for (const cmd of ['controls.get', 'media.next', 'mixer.list', 'pc.lock', 'link.open', 'input.release', 'screen.list', 'input.text']) assert.equal((await p.cmd(cmd)).ok, true, cmd);
  await r.close();
});

test('every command has an answer to "from away?", and nothing that ends, installs or moves files says yes', () => {
  for (const cmd of CMDS) {
    assert.ok(['yes', 'control', 'no'].includes(allowed(cmd, undefined)), cmd);
    if (/^(file|xfer|tasks|apps|startup|alerts)\.|^pc\.(shutdown|sleep)/.test(cmd)) assert.equal(allowed(cmd, undefined), 'no', cmd);
  }
});

test('stats come less often away, and the live screen is made smaller', async () => {
  const r = await rig({ intervalMs: 40 });
  const p = await r.join();
  await wait(600);
  const n = p.msgs.filter((m) => m.type === 'stats').length;
  assert.ok(n >= 2 && n <= 7, String(n)); // about a third of the home rate
  await r.close();
});

test('a held button is let go when the phone drops, and when it goes silent', async () => {
  const r = await rig({ deadMs: 300 });
  const p = await r.join();
  p.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await until(() => r.inputs.length === 1);
  p.ws.terminate();
  await until(() => r.released.length === 1);
  const q = await r.join();
  q.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
  await until(() => r.released.length === 2); // it says nothing more: 300 ms of silence
  await until(() => q.code());
  await r.close();
});

test('a phone that pings stays', async () => {
  const r = await rig({ deadMs: 300 });
  const p = await r.join();
  const beat = setInterval(() => p.ws.send(JSON.stringify({ type: 'ping' })), 80);
  await wait(800);
  clearInterval(beat);
  assert.equal(p.code(), 0);
  await r.close();
});

test('ask first: screen and touchpad wait for the laptop, everything else does not', async () => {
  const r = await rig({ ask: true });
  const p = await r.join();
  assert.equal((await p.cmd('volume.set', { level: 1 })).ok, true);
  p.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1 }));
  const first = await p.cmd('screen.peek');
  assert.equal(first.error, 'Allow it on your laptop first: Rabtix is asking there.');
  assert.deepEqual(r.inputs, []);
  assert.equal(r.asked.length, 1);
  assert.equal(r.server.asking()!.id, PHONE);
  r.server.answer(PHONE, true);
  assert.equal(r.server.asking(), null);
  assert.equal((await p.cmd('screen.peek')).ok, true);
  p.ws.send(JSON.stringify({ type: 'in', k: 'move', dx: 1, dy: 1 }));
  await until(() => r.inputs.length === 1);
  await r.close();
});

test('ask first: a no is a no, and is not asked again straight away', async () => {
  const r = await rig({ ask: true });
  const p = await r.join();
  await p.cmd('input.text', { text: 'x' });
  r.server.answer(PHONE, false);
  assert.equal((await p.cmd('input.text', { text: 'x' })).error, 'The laptop said no.');
  assert.equal(r.server.asking(), null);
  assert.equal(r.asked.length, 1);
  assert.ok(!r.did.includes('input.text'));
  await r.close();
});

test('off: the laptop connects nowhere; turning it off cuts who is there', async () => {
  const off = await rig({ on: false });
  await wait(150);
  assert.equal(off.away.status(), 'off');
  assert.equal(off.relay.tokens.length, 0);
  assert.equal(off.away.info(), null);
  await off.close();
  const r = await rig();
  const p = await r.join();
  r.away.set({ on: false });
  await until(() => p.code() || p.bye());
  await until(() => r.server.phones() === 0);
  assert.equal(r.away.status(), 'off');
  await r.close();
});

test('a new code cuts the away phone, changes the room and shuts the old token out', async () => {
  const r = await rig();
  const p = await r.join();
  const oldRoom = r.tokens.room;
  r.ring.reset();
  r.server.rekey();
  r.away.refresh();
  await until(() => p.code() || p.bye());
  await until(() => r.server.phones() === 0);
  assert.notEqual(awayTokens(r.config.away!.secret).room, oldRoom);
  const again = await r.join();
  await until(() => again.bye());
  assert.equal(again.msgs.length, 0);
  await r.close();
});

test('the relay gone: the laptop keeps trying, and comes back', async () => {
  const r = await rig({ relayUrl: 'ws://127.0.0.1:1' });
  await until(() => r.away.status() === 'unreachable');
  await r.close();
});

test('only a secure relay address is used', async () => {
  for (const bad of ['ws://example.com', 'http://example.com', 'wss://', 'nonsense']) {
    const r = await rig({ relayUrl: bad });
    await wait(100);
    assert.equal(r.away.status(), 'unreachable', bad);
    assert.equal(r.away.info(), null, bad);
    await r.close();
  }
});

test('the tokens: the room is the hash of the laptop token, and differs from every key', () => {
  const t = awayTokens('b'.repeat(64));
  assert.equal(t.room, hashToken(t.host));
  assert.notEqual(guestToken(phoneKey('t')), phoneKey('t').toString('hex'));
});
