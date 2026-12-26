import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer, type ServerOpts } from '../src/server.ts';
import { createFakeClipboard } from '../src/clipboard.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { createXfer, createToPhone, memoryFileStore } from '../src/xfer.ts';
import { createPhoneLink } from '../src/phoneLink.ts';
import { createInput, fakeInputSink } from '../src/input.ts';
import { fakeStats } from '../src/fakeStats.ts';
import { CMDS, type Alert } from '../src/protocol.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 3000) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error('timed out'); await wait(5); } };
const FEATURES = ['watch', 'history', 'alerts', 'xfer', 'link', 'sent', 'ring', 'discord', 'hidden', 'follow'];
const STATUS = { cpu: 7, temp: 55, battery: 80, plugged: true };
const alert = (id: number): Alert => ({ id, at: 1, kind: 'test', title: 't', text: `n${id}` });

type Client = { ws: WebSocket; msgs: any[]; closed: Promise<{ code: number; reason: string }> };
function open(port: number, token = 'secret', o: WebSocket.ClientOptions = {}): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new Phone(`ws://127.0.0.1:${port}`, token, { maxPayload: 1e9, ...o });
    const msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    const closed = new Promise<{ code: number; reason: string }>((r) => ws.on('close', (code, reason) => r({ code, reason: reason.toString() })));
    ws.on('close', () => resolve({ ws, msgs, closed })); // refused at the handshake
    ws.on('open', () => resolve({ ws, msgs, closed }));
    ws.on('error', reject);
  });
}

async function rig(o: Partial<ServerOpts> = {}, watch: Partial<NonNullable<ServerOpts['watch']>> = {}) {
  const log: Alert[] = [];
  const s = await startServer({ port: 0, keys: keys('secret'), intervalMs: 20, ...o, watch: { missed: (since) => log.filter((a) => a.id > since), status: () => STATUS, ...watch } });
  const login = async (hello: object = {}, ws: WebSocket.ClientOptions = {}) => {
    const c = await open(s.port, 'secret', ws);
    c.ws.send(JSON.stringify({ type: 'hello', token: 'secret', ...hello }));
    await until(() => c.msgs.length > 0 || c.ws.readyState !== WebSocket.OPEN);
    return c;
  };
  return { s, log, login, watcher: (extra: object = {}, ws: WebSocket.ClientOptions = {}) => login({ role: 'watch', ...extra }, ws) };
}
const types = (c: Client) => c.msgs.map((m) => m.type);

test('a watcher gets ready, its missed alerts oldest first, a status, then live alerts and status', async () => {
  const r = await rig({}, { statusMs: 40 });
  r.log.push(alert(1), alert(2), alert(3));
  const w = await r.watcher({ since: 1 });
  await until(() => w.msgs.length >= 4);
  assert.deepEqual(w.msgs[0], { type: 'ready', features: FEATURES });
  assert.deepEqual(w.msgs.slice(1, 3), [{ type: 'alert', ...alert(2) }, { type: 'alert', ...alert(3) }]);
  assert.deepEqual(w.msgs[3], { type: 'status', ...STATUS });
  await r.s.alert(alert(4));
  await until(() => w.msgs.some((m) => m.id === 4));
  await until(() => types(w).filter((t) => t === 'status').length >= 3);
  assert.equal(w.msgs.filter((m) => m.type === 'alert').length, 3);
  assert.ok(types(w).every((t) => t === 'ready' || t === 'alert' || t === 'status'));
  await r.s.close();
});

test('no since (first connection): only new alerts; a since above every id sends nothing old', async () => {
  const r = await rig();
  r.log.push(alert(1), alert(2));
  const a = await r.watcher(), b = await r.watcher({ since: 999 }), c = await r.watcher({ since: -5 });
  await wait(60);
  for (const w of [a, b, c]) assert.deepEqual(types(w), ['ready', 'status']);
  await r.s.alert(alert(3));
  await until(() => [a, b, c].every((w) => types(w).includes('alert')));
  await r.s.close();
});

test('an alert raised while a watcher is logging in arrives exactly once', async () => {
  const r = await rig();
  const c = await open(r.s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret', role: 'watch', since: 0 }));
  r.log.push(alert(1)); await r.s.alert(alert(1)); // raised before the server has seen the hello
  await wait(60);
  r.log.push(alert(2)); await r.s.alert(alert(2)); // raised after
  await wait(60);
  assert.deepEqual(c.msgs.filter((m) => m.type === 'alert').map((m) => m.id), [1, 2]);
  await r.s.close();
});

test('ready lists the features for an ordinary phone too, and any other role is an ordinary phone', async () => {
  const r = await rig();
  for (const role of [undefined, 'phone']) {
    const c = await r.login({ role });
    assert.deepEqual(c.msgs[0].features, FEATURES);
    await until(() => types(c).includes('stats'));
    c.ws.close(); await c.closed;
  }
  await r.s.close();
});

test('a server with nothing to watch lists no features, and still never treats a watcher as a phone', async () => {
  const s = await startServer({ port: 0, keys: keys('secret'), intervalMs: 20 });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 'secret', role: 'watch' }));
  await until(() => c.msgs.length >= 2);
  await wait(60);
  assert.deepEqual(c.msgs, [{ type: 'ready' }, { type: 'status', cpu: null, temp: null, battery: null, plugged: null }]);
  assert.equal(s.phones(), 0);
  await s.close();
});

test('a watcher gets nothing of what an ordinary phone gets, and phones() and broadcast() ignore it', async () => {
  const clip = createFakeClipboard();
  const r = await rig({ clipboard: clip.source, clipFiles: clip.files, media: { read: async () => ({ key: 'k', title: 't', artist: 'a', album: '', playing: true, position: 0, duration: 1 }), art: async () => 'data:x' }, lyrics: async () => null });
  const w = await r.watcher();
  const p = await r.login();
  assert.equal(r.s.phones(), 1);
  await wait(60); // the clipboard's first look is its starting point
  clip.copy({ kind: 'text', text: 'private' });
  r.s.broadcast({ type: 'clipDel', id: 9 });
  await until(() => ['stats', 'nowPlaying', 'art', 'clipAdd', 'clipDel'].every((t) => types(p).includes(t)));
  await r.s.alert(alert(1));
  await wait(60);
  assert.deepEqual(types(w), ['ready', 'status', 'alert']);
  assert.ok(!types(p).includes('alert') && !types(p).includes('status'));
  await r.s.close();
});

test('a lone watcher causes no stats, clipboard or media polling', async () => {
  let stats = 0, seq = 0, media = 0;
  const clip = createFakeClipboard();
  const r = await rig({ getStats: () => { stats++; return fakeStats(); }, clipboard: { ...clip.source, seq: async () => { seq++; return 1; } }, media: { read: async () => { media++; return null; }, art: async () => null } });
  await r.watcher();
  await wait(150);
  assert.deepEqual([stats, seq, media, r.s.phones()], [0, 0, 0, 0]);
  await r.s.close();
});

test('commands and input from a watcher are ignored without a reply; more than 20 messages in a minute closes it', async () => {
  const sink = fakeInputSink(), ran: string[] = [];
  const r = await rig({ input: createInput({ sink }), dispatch: async (c) => { ran.push(c); } });
  let n = 0;
  for (let i = 0; i < CMDS.length; i += 10) { // ten commands and ten inputs on each watcher: within the limit
    const w = await r.watcher();
    for (const cmd of CMDS.slice(i, i + 10)) w.ws.send(JSON.stringify({ type: 'cmd', id: ++n, cmd, args: {} }));
    for (let k = 0; k < 8; k++) w.ws.send(JSON.stringify({ type: 'in', k: 'btn', b: 'left', down: true }));
    w.ws.send('garbage'); w.ws.send(JSON.stringify({ type: 'hello', token: 'secret' }));
    await wait(40);
    assert.equal(w.ws.readyState, WebSocket.OPEN);
    assert.deepEqual(types(w), ['ready', 'status']);
    w.ws.close(); await w.closed;
  }
  assert.equal(n, CMDS.length);
  assert.deepEqual(ran, []);
  assert.deepEqual(sink.log, []);
  const loud = await r.watcher();
  for (let i = 0; i < 21; i++) loud.ws.send('x');
  assert.equal((await loud.closed).code, 1008);
  assert.equal(r.s.phones(), 0);
  await r.s.close();
});

test('login: a wrong token closes with 1008, and a hello over 4 KB is refused', async () => {
  const r = await rig();
  const bad = await open(r.s.port, 'nope');
  bad.ws.send(JSON.stringify({ type: 'hello', token: 'nope', role: 'watch', since: 0 }));
  assert.deepEqual(await bad.closed, { code: 1008, reason: 'unauthorized' });
  const big = await open(r.s.port);
  big.ws.send(JSON.stringify({ type: 'hello', token: 'secret', role: 'watch', pad: 'x'.repeat(5000) }));
  assert.equal((await big.closed).code, 1008);
  assert.deepEqual([...bad.msgs, ...big.msgs], []);
  await r.s.close();
});

test('a held button is released when the last ordinary phone leaves, though a watcher remains', async () => {
  const sink = fakeInputSink();
  const r = await rig({ input: createInput({ sink }) });
  const w = await r.watcher(), p = await r.login();
  p.ws.close(); await p.closed; await wait(50);
  assert.deepEqual(sink.log, [['releaseAll']]);
  w.ws.close(); await w.closed; await wait(50);
  assert.equal(sink.log.length, 1, 'a watcher leaving releases nothing');
  await r.s.close();
});

test('the sixth watcher is refused with 1013 and the others stay', async () => {
  const r = await rig();
  const five: Client[] = [];
  for (let i = 0; i < 5; i++) five.push(await r.watcher({ device: `d${i}` }));
  const sixth = await r.watcher({ device: 'new' });
  assert.deepEqual(await sixth.closed, { code: 1013, reason: 'too many' });
  assert.deepEqual(sixth.msgs, []);
  const anonymous = await r.watcher();
  assert.equal((await anonymous.closed).code, 1013);
  await r.s.alert(alert(1));
  await until(() => five.every((w) => types(w).includes('alert')));
  const phone = await r.login(); // the limit is for watchers only
  assert.equal(phone.msgs[0].type, 'ready');
  await r.s.close();
});

test('a new watcher from the same phone replaces its old one, even when all five places are taken', async () => {
  const r = await rig();
  const five: Client[] = [];
  for (let i = 0; i < 5; i++) five.push(await r.watcher({ device: `d${i}` }));
  (five[2].ws as any)._socket.pause(); // half-dead: it will never answer a closing handshake
  const again = await r.watcher({ device: 'd2' });
  assert.equal(again.msgs[0].type, 'ready');
  await r.s.alert(alert(1));
  await until(() => types(again).includes('alert'));
  assert.equal((await (await r.watcher({ device: 'other' })).closed).code, 1013, 'still five');
  await r.s.close();
});

test('a silent watcher is dropped after its own limit; an answering one stays; the phone rule does not touch watchers', async () => {
  const r = await rig({ heartbeat: { pingMs: 20, deadMs: 80 } }, { pingMs: 100, deadMs: 300 });
  const t0 = Date.now();
  const dead = await r.watcher({}, { autoPong: false });
  const live = await r.watcher();
  const talker = await r.watcher({}, { autoPong: false });
  const pinger = await r.watcher({}, { autoPong: false });
  const phone = await r.login({}, { autoPong: false });
  const talk = setInterval(() => { talker.ws.send('hi'); pinger.ws.ping(); }, 100);
  await phone.closed;
  assert.equal(dead.ws.readyState, WebSocket.OPEN, 'the 2 s phone rule did not apply to the watcher');
  await dead.closed;
  assert.ok(Date.now() - t0 >= 300);
  await wait(300);
  clearInterval(talk);
  for (const w of [live, talker, pinger]) assert.equal(w.ws.readyState, WebSocket.OPEN);
  await r.s.close();
});

test('a watcher that stops reading delays nobody, and alert() gives up waiting after 1 s', async () => {
  const r = await rig();
  const stuck = await r.watcher(), ok = await r.watcher(), phone = await r.login();
  (stuck.ws as any)._socket.pause();
  const t0 = Date.now();
  const sent = r.s.alert({ ...alert(1), text: 'x'.repeat(30_000_000) });
  await until(() => ok.msgs.some((m) => m.id === 1), 2000);
  const before = phone.msgs.length;
  await until(() => phone.msgs.length > before + 3);
  await sent;
  const took = Date.now() - t0;
  assert.ok(took >= 900 && took < 2500, `took ${took} ms`);
  stuck.ws.terminate();
  await r.s.close();
});

test('alert() resolves at once with no watcher, and when the watcher has been handed it', async () => {
  const r = await rig();
  let t0 = Date.now();
  await r.s.alert(alert(1));
  const w = await r.watcher();
  await r.s.alert(alert(2));
  assert.ok(Date.now() - t0 < 500);
  await until(() => w.msgs.some((m) => m.id === 2));
  await r.s.close();
});

test('close() ends watchers and their timers', async () => {
  let asked = 0;
  const r = await rig({}, { statusMs: 20, status: () => { asked++; return STATUS; } });
  const w = await r.watcher();
  await r.s.close();
  await w.closed;
  const n = asked;
  await wait(80);
  assert.equal(asked, n);
});

test('a throwing status or missed never hurts the connection', async () => {
  const r = await rig({}, { statusMs: 20, status: () => { throw new Error('boom'); }, missed: () => { throw new Error('boom'); } });
  const w = await r.watcher({ since: 0 });
  await wait(60);
  await r.s.alert(alert(1));
  await until(() => types(w).includes('alert'));
  assert.deepEqual(types(w), ['ready', 'alert']);
  await r.s.close();
});

const oid = 'b'.repeat(24);
async function xrig(o: Partial<ServerOpts> = {}) {
  let r: Awaited<ReturnType<typeof rig>>;
  const store = memoryFileStore();
  const phoneLink = createPhoneLink({ send: (c, m) => r.s.sendTo(c, m) });
  const xfer = createXfer({ store, room: () => store.room(), push: (d, m) => r.s.toFiles(d, m), announce: (m) => phoneLink.announce(m) });
  r = await rig({ xfer, phoneLink, dispatchFor: (clipboard) => createDispatcher(fakeControls(), { clipboard, files: createToPhone(store), sent: phoneLink }), ...o });
  let n = 0;
  const call = async (c: Client, cmd: string, args: object = {}) => {
    const id = ++n;
    c.ws.send(JSON.stringify({ type: 'cmd', id, cmd, args }));
    await until(() => c.msgs.some((m) => m.type === 'result' && m.id === id));
    return c.msgs.find((m) => m.type === 'result' && m.id === id);
  };
  return { ...r, xfer, phoneLink, call, filer: (device: string) => r.login({ role: 'files', device, name: 'Pixel', can: ['xfer'] }) };
}

test('files role hears no stats and is not a phone', async () => {
  const r = await xrig();
  const f = await r.filer('d1');
  await wait(80);
  r.s.broadcast({ type: 'clipDel', id: 1 });
  await r.call(f, 'xfer.offer', { offerId: oid, files: [{ name: 'a', size: 1 }] });
  await r.xfer.answer(oid, true);
  await until(() => types(f).includes('xfer'));
  assert.deepEqual(types(f), ['ready', 'result', 'xfer']);
  assert.equal(r.s.phones(), 0);
  assert.equal(r.xfer.list()[0].phone, 'Pixel');
  f.ws.close(); await f.closed;
  await until(() => r.xfer.list()[0].state === 'waiting');
  await r.s.close(); await r.xfer.close();
});

test('files role may only call xfer', async () => {
  const r = await xrig();
  const f = await r.filer('d1');
  for (const cmd of ['controls.get', 'file.list', 'xfer.room', 'link.open', 'pc.shutdown']) assert.equal((await r.call(f, cmd)).error, "That isn't allowed here.", cmd);
  assert.equal((await r.call(f, 'ring.found', { id: 'x' })).ok, true);
  const p = await r.login();
  assert.equal((await r.call(p, 'xfer.chunk', {})).error, "That isn't allowed here.");
  await r.s.close();
});

test('role files without device is refused', async () => {
  const r = await xrig();
  const c = await r.login({ role: 'files' });
  assert.equal((await c.closed).code, 1008);
  await r.s.close();
});

test('fifth files connection is closed; the same device replaces its old one', async () => {
  const r = await xrig();
  const four = [await r.filer('d1'), await r.filer('d2'), await r.filer('d3'), await r.filer('d4')];
  const fifth = await r.filer('d5');
  assert.equal((await fifth.closed).code, 1013);
  const again = await r.filer('d1');
  assert.deepEqual(await four[0].closed, { code: 1000, reason: 'replaced' });
  assert.equal(again.msgs[0].type, 'ready');
  await r.s.close();
});

test('a silent files connection is dropped', async () => {
  const r = await xrig({ filesHeartbeat: { pingMs: 20, deadMs: 100 } });
  const f = await r.login({ role: 'files', device: 'd1' }, { autoPong: false });
  await f.closed;
  await r.s.close();
});

test("old app's file.begin says update", async () => {
  const r = await xrig();
  const p = await r.login();
  assert.equal((await r.call(p, 'file.begin', { name: 'a', size: 1 })).error, 'Update Rabtix on your phone to send files.');
  assert.deepEqual((await r.call(p, 'file.cancel', { fileId: 'x' })).data, { saved: false });
  await r.s.close();
});

test('pending offer reaches a phone that joins', async () => {
  const r = await xrig();
  const { id } = r.xfer.offerOut([{ name: 'a.txt', size: 1, read: async () => new Uint8Array(1), close: async () => {} }]);
  const app = await r.login({ can: ['xfer'] }), w = await r.watcher({ can: ['xfer'] }), old = await r.login();
  await until(() => types(app).includes('offer') && types(w).includes('offer'));
  await r.xfer.cancel(id);
  await until(() => types(app).includes('offerEnd') && types(w).includes('offerEnd'));
  assert.ok(!types(old).some((t) => t.startsWith('offer')));
  await r.s.close();
});

test('watch message stays under 8192 characters with 100 long Arabic names', async () => {
  const r = await xrig();
  const sizes: number[] = [];
  const w = await r.watcher({ can: ['xfer'] });
  w.ws.on('message', (d) => sizes.push(d.toString().length));
  r.xfer.offerOut(Array.from({ length: 100 }, (_, i) => ({ name: `${'م'.repeat(140)}${i}`, size: Math.floor(Number.MAX_SAFE_INTEGER / 200), read: async () => new Uint8Array(0), close: async () => {} })));
  await until(() => types(w).includes('offer'));
  const m = w.msgs.find((x) => x.type === 'offer');
  assert.equal(m.files.length, 8);
  assert.equal(m.count, 100);
  assert.ok(sizes.every((n) => n < 8192));
  await r.s.close(); await r.xfer.close();
});

test('the one connected phone is known by its own name; none or two are not', async () => {
  const r = await rig();
  assert.equal(r.s.phoneName(), '');
  const a = await r.login({ name: 'Pixel 8' });
  assert.equal(r.s.phoneName(), 'Pixel 8');
  await r.watcher({ name: 'Watcher' });
  assert.equal(r.s.phoneName(), 'Pixel 8');
  await r.login({ name: 'Galaxy' });
  assert.equal(r.s.phoneName(), '');
  a.ws.close();
  await until(() => r.s.phoneName() === 'Galaxy');
  await r.s.close();
});
