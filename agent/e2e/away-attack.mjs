// Tries to break into "away from home": the real laptop program (FAKE=1) and the relay under Cloudflare's local
// engine, attacked by hand-made clients. Every line printed is an attack that got nowhere (or a thing that must still work).
//
// Run: node agent/e2e/away-attack.mjs <path to the wrangler command>   Nothing leaves this computer.
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const WebSocket = createRequire(join(root, 'agent/package.json'))('ws');
const { CMDS } = await import(join(root, 'agent/src/protocol.ts'));
const { initiate } = await import(join(root, 'agent/src/noise.ts'));
const { helloFrame, prologue, records, createJoiner } = await import(join(root, 'agent/src/secure.ts'));

const wrangler = process.argv[2] ?? 'wrangler';
const work = mkdtempSync(join(tmpdir(), 'rabtix-attack-'));
const RELAY = 8796, AGENT = 20000 + Math.floor(Math.random() * 20000);
const started = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ms = 40_000) => { for (const end = Date.now() + ms; ; await wait(200)) { try { if (await what()) return; } catch { /* not yet */ } if (Date.now() > end) throw new Error(`never happened: ${what}`); } };
const run = (cmd, args, env) => {
  const child = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  child.stdout.on('data', (d) => out.push(d)); child.stderr.on('data', (d) => out.push(d));
  const stop = () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill(); });
  started.push(stop);
  return { text: () => Buffer.concat(out).toString(), stop };
};

const hmac = (key, use) => createHmac('sha256', Buffer.from(key, 'hex')).update(use).digest('hex');
const sha = (hex) => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const secret = randomBytes(32).toString('hex'), pairSecret = randomBytes(32).toString('hex');
const phones = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc'].map((id) => { const key = randomBytes(32).toString('hex'); return { id, key, token: hmac(key, 'rabtix away guest'), confirmed: true }; });
const [P1, P2, P3] = phones;
const host = hmac(secret, 'rabtix away host'), room = sha(host);

/** A raw connection to the relay: what arrives, and how it ended. */
function raw(roomName, protocols, port = RELAY) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/away/${roomName}`, protocols);
  const got = [], c = { ws, got, code: null, status: null };
  ws.on('message', (d, isBinary) => got.push(isBinary ? d : d.toString()));
  ws.on('unexpected-response', (_q, res) => { c.status = res.statusCode; ws.terminate(); });
  ws.on('error', () => {});
  ws.on('close', (code) => { c.code ??= code; });
  c.opened = new Promise((r) => { ws.on('open', () => r(true)); ws.on('close', () => r(false)); });
  // the relay says 'bye' in words first; either way counts as the end
  c.ended = () => until(() => { const bye = got.find((m) => typeof m === 'string' && m.includes('"bye"')); if (bye) c.code = JSON.parse(bye).code; return c.code !== null || c.status !== null; }, 15_000).then(() => c.status ?? c.code);
  return c;
}
const refused = async (roomName, protocols) => { const c = raw(roomName, protocols); const end = await c.ended(); c.ws.terminate(); return end; };

/** A hand-made phone. Returns once the laptop has answered the handshake. */
async function phone(p, { away = true, hello = { type: 'hello' }, psk = p.key, asId = p.id, token = p.token } = {}) {
  const c = raw(room, ['rabtix', token]);
  assert.ok(await c.opened, 'the relay did not answer');
  const hand = initiate(Buffer.from(psk, 'hex'), { prologue: prologue(asId, away) });
  const first = helloFrame(asId, hand.message);
  c.ws.send(first);
  await until(() => c.got.length || c.code !== null, 15_000);
  const reply = c.got.shift();
  if (!Buffer.isBuffer(reply)) { if (typeof reply === 'string') c.code = JSON.parse(reply).code; return Object.assign(c, { first, refused: await c.ended() }); }
  const session = hand.finish(reply);
  const joiner = createJoiner(20_000_000), messages = [], sent = [];
  let at = 0;
  const read = () => { while (at < c.got.length) { const f = c.got[at++]; if (!Buffer.isBuffer(f)) continue; const whole = joiner(session.open(f)); if (whole) messages.push(JSON.parse(String(whole))); } };
  const send = (m) => { for (const r of records(Buffer.from(JSON.stringify(m)))) { const f = session.seal(r); sent.push(f); c.ws.send(f); } };
  const next = async (fits, what) => { let found; await until(() => { read(); return (found = messages.find(fits)); }, 12_000).catch(() => { throw new Error(`no answer: ${what}`); }); messages.splice(messages.indexOf(found), 1); return found; };
  let id = 0;
  const cmd = async (name, args) => { const n = ++id; send({ type: 'cmd', id: n, cmd: name, ...(args ? { args } : {}) }); return next((m) => m.type === 'result' && m.id === n, name); };
  if (hello) send(hello);
  return Object.assign(c, { first, session, send, next, cmd, sent, messages }); // the same object: its end shows on it
}

const ok = (text) => console.log(`ok: ${text}`);

try {
  const relayArgs = ['dev', '--port', String(RELAY), '--ip', '127.0.0.1', '--persist-to', join(work, 'relay')];
  const relayEnv = { WRANGLER_SEND_METRICS: 'false', XDG_CONFIG_HOME: join(work, 'xdg') };
  let relay = run(wrangler, relayArgs, relayEnv);
  await until(async () => (await fetch(`http://127.0.0.1:${RELAY}/`)).ok, 60_000);

  const agent = join(work, 'agent');
  mkdirSync(agent);
  cpSync(join(root, 'agent/src'), join(agent, 'src'), { recursive: true });
  cpSync(join(root, 'agent/package.json'), join(agent, 'package.json'));
  symlinkSync(join(root, 'agent/node_modules'), join(agent, 'node_modules'));
  writeFileSync(join(agent, 'config.json'), JSON.stringify({ token: randomBytes(16).toString('hex'), port: AGENT, pairSecret, phones: phones.map(({ id, key, confirmed }) => ({ id, key, confirmed })), away: { on: true, ask: false, secret }, relay: `ws://127.0.0.1:${RELAY}` }));
  const net = "data:text/javascript,import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';os.networkInterfaces=()=>({lan:[{family:'IPv4',internal:false,address:'192.168.1.2'}]});syncBuiltinESMExports()";
  const laptop = run(process.execPath, ['--import', net, join(agent, 'src/main.ts')], { FAKE: '1', NO_BROWSER: '1', DASHY_FAKE_FILES_DIR: join(work, 'files') });
  await until(() => existsSync(join(agent, 'ui.json')));
  const ui = JSON.parse(readFileSync(join(agent, 'ui.json'), 'utf8'));
  const api = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${ui.port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-rabtix-key': ui.key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(res.ok, `${path}: ${res.status}`);
    return res.json().catch(() => ({}));
  };
  await until(async () => (await api('/api/state')).away.status === 'ready');

  // --- the real thing first, so every "no" below means something ---
  const good = await phone(P1);
  const ready = await good.next((m) => m.type === 'ready', 'ready');
  assert.ok((await good.cmd('controls.get')).ok);
  assert.equal(ready.away.room, room);
  ok('a paired phone gets in through the relay and is answered');

  // --- strangers at the relay ---
  assert.equal(await refused(room, []), 404);
  assert.equal(await refused(room, ['rabtix']), 404);
  assert.equal(await refused(room, ['other', P1.token]), 404);
  assert.equal(await refused(room, ['rabtix', 'abc']), 404);
  assert.equal(await refused(room, ['rabtix', 'a'.repeat(4000)]), 404);
  ok('no token, a short one, a huge one or the wrong word: plain "not found", no room woken');
  assert.equal(await refused(room, ['rabtix', randomBytes(32).toString('hex')]), 4001);
  ok('a made-up token for this laptop’s room: not allowed');
  assert.equal(await refused(room, ['rabtix', room]), 4001);
  ok('knowing the room’s name is not enough to get in, or to pose as the laptop');
  assert.equal(await refused(randomBytes(32).toString('hex'), ['rabtix', P1.token]), 4004);
  ok('guessing rooms finds nothing');

  // --- a thief of one relay token (what Cloudflare itself could see) ---
  assert.equal((await phone(P2, { psk: randomBytes(32).toString('hex') })).refused, 1008);
  ok('a stolen relay token without the phone’s key: the laptop refuses');
  assert.equal((await phone(P2, { away: false })).refused, 1008);
  ok('a handshake made for the home road: refused from away');
  assert.equal((await phone(P2, { asId: 'pair', psk: pairSecret })).refused, 1008);
  ok('pairing a new phone from away, even with the QR code: refused');
  assert.equal((await phone(P2, { asId: 'local' })).refused, 1008);
  ok('the key for this computer, from away: refused');

  // --- recorded traffic played back ---
  {
    const c = raw(room, ['rabtix', P1.token]);
    await c.opened;
    c.ws.send(good.first);
    await until(() => c.got.length);
    for (const f of good.sent) c.ws.send(f);
    assert.equal(await c.ended(), 1008);
    ok('a recorded conversation played again: nothing runs, the connection is cut');
  }
  const again = await phone(P1);
  await again.next((m) => m.type === 'ready', 'ready');
  {
    const f = again.session.seal(records(Buffer.from('{"type":"cmd","id":9,"cmd":"mute.toggle"}'))[0]);
    f[f.length - 1] ^= 1;
    again.ws.send(f);
    assert.equal(await again.ended(), 1008);
    ok('one changed byte on the way: the laptop cuts the connection');
  }
  const twice = await phone(P1);
  await twice.next((m) => m.type === 'ready', 'ready');
  await twice.cmd('controls.get');
  twice.ws.send(twice.sent.at(-1));
  assert.equal(await twice.ended(), 1008);
  ok('one message sent twice: refused the second time');

  // --- a real phone asking for what stays home ---
  const p = await phone(P1);
  await p.next((m) => m.type === 'ready', 'ready');
  // every command the laptop knows is tried, so a new one can't slip through unnoticed
  const AWAY_YES = /^(controls\.get|volume\.set|mute\.toggle|brightness\.set|media\.|mixer\.|yt\.(?!signin|setBrowser)|clip\.(send|use|delete)$|link\.open|sent\.get|history\.get|sensors\.get|power\.get|pc\.lock|input\.|screen\.)/;
  const stays = CMDS.filter((c) => !AWAY_YES.test(c));
  for (const name of [...stays, 'clip.send']) {
    const r = await p.cmd(name, name === 'clip.send' ? { kind: 'image', data: 'x' } : { name: 'chrome' });
    assert.equal(r.ok, false, `${name} ran from away`);
    assert.match(r.error, /home only/i, `${name}: ${r.error}`);
  }
  ok(`${stays.length} kinds of command stay at home (shutdown, sleep, tasks, programs, files, settings…), and pictures to the clipboard`);
  for (const role of ['watch', 'files']) {
    const r = await phone(P2, { hello: { type: 'hello', role, device: 'd1' } });
    assert.equal(await r.ended(), 1008, role);
  }
  ok('the background and file connections cannot be opened from away');

  // --- making a mess at the relay ---
  const two = await phone(P2);
  await two.next((m) => m.type === 'ready', 'ready');
  assert.equal((await phone(P3)).refused, 4008);
  ok('a third phone while two are connected: full');
  two.ws.send(Buffer.alloc(100_000));
  assert.equal(await two.ended(), 4009);
  ok('an oversized piece: that connection is dropped');
  const liar = await phone(P2);
  await liar.next((m) => m.type === 'ready', 'ready');
  liar.ws.send(JSON.stringify({ t: 'allow', hashes: [sha(randomBytes(32).toString('hex'))] }));
  assert.equal(await liar.ended(), 4001);
  assert.ok((await p.cmd('controls.get')).ok);
  ok('a phone speaking as the laptop (to change who may come): dropped, and nothing changed');
  await Promise.all(Array.from({ length: 200 }, () => refused(randomBytes(32).toString('hex'), ['rabtix', randomBytes(32).toString('hex')])));
  assert.ok((await p.cmd('controls.get')).ok);
  ok('200 strangers at once: the real phone is still served');

  // --- the owner's switches ---
  await api('/api/away', { ask: true });
  let r = await p.cmd('screen.peek', { follow: true });
  assert.equal(r.ok, false);
  const asking = (await api('/api/state')).away.asking;
  assert.ok(asking, 'the laptop shows no question');
  await api('/api/away/answer', { id: asking.id, allow: false });
  assert.equal((await p.cmd('screen.peek', { follow: true })).ok, false);
  ok('"Ask me first": no screen until the person at the laptop says yes; "no" holds');
  await api('/api/away', { ask: false });
  assert.ok((await p.cmd('screen.peek', { follow: true })).ok);
  await api('/api/away', { on: false });
  await until(() => p.ws.readyState === WebSocket.CLOSED || p.got.some((m) => typeof m === 'string' && m.includes('bye')), 20_000);
  assert.equal(await refused(room, ['rabtix', P1.token]), 4004);
  ok('switching away off drops the phone at once, and nothing gets in after');
  await api('/api/away', { on: true });
  await until(async () => (await api('/api/state')).away.status === 'ready');

  // --- the relay going down ---
  await relay.stop();
  await until(async () => (await api('/api/state')).away.status !== 'ready');
  {
    const ws = new WebSocket(`ws://127.0.0.1:${AGENT}`);
    const hand = initiate(Buffer.from(P1.key, 'hex'), { prologue: prologue(P1.id) });
    await new Promise((res, rej) => { ws.on('open', () => ws.send(helloFrame(P1.id, hand.message))); ws.on('message', res); ws.on('error', rej); });
    ws.close();
  }
  ok('with the relay down, home works as before');
  relay = run(wrangler, relayArgs, relayEnv);
  await until(async () => (await api('/api/state')).away.status === 'ready', 90_000);
  ok('when the relay is back, the laptop returns to it by itself');

  // --- the remedy for a lost or stolen phone ---
  const lost = await phone(P1);
  await lost.next((m) => m.type === 'ready', 'ready');
  await api('/api/new-code', {});
  await until(() => lost.ws.readyState === WebSocket.CLOSED, 20_000);
  assert.equal(await refused(room, ['rabtix', P1.token]), 4004);
  ok('"New code" cuts a connected phone at once, and its old address leads nowhere');

  const logPath = join(agent, 'rabtix.log');
  const saved = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  const logs = laptop.text() + relay.text() + saved;
  for (const [what, value] of [['a phone key', P1.key], ['a phone’s relay token', P1.token], ['the laptop’s relay token', host], ['the away secret', secret]]) assert.ok(!logs.includes(value), `${what} is in a log`);
  assert.ok(!saved.includes(pairSecret) && !relay.text().includes(pairSecret));
  ok('no key, token or secret in any log');
} catch (e) {
  process.exitCode = 1;
  console.error('FAILED:', e.stack);
} finally {
  for (const stop of started.reverse()) await stop();
  console.log(`logs: ${work}`);
  process.exit();
}
