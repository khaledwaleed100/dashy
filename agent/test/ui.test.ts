import { test } from 'node:test';
import { Phone, keys, settings } from './client.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createUiApi, type UiApiDeps } from '../src/ui/api.ts';
import { askToShow, startUiServer } from '../src/ui/server.ts';
import { createReceived, FILES_PS1 } from '../src/ui/files.ts';
import { loadOrCreateConfig, saveConfig } from '../src/config.ts';
import { startServer } from '../src/server.ts';
import { createKeyring } from '../src/phones.ts';
import { createAlerts } from '../src/alerts.ts';
import { fakeStartup } from '../src/startup.ts';
import { fakeYouTube } from '../src/fakeYouTube.ts';
import { createNotices } from '../src/ui/files.ts';
import { nodeFileStore } from '../src/nodeFileStore.ts';
import { createXfer, type UiTransfer } from '../src/xfer.ts';
import { createPhoneLink } from '../src/phoneLink.ts';
import { createOutbox } from '../src/outbox.ts';
import { createPhoto, PHOTO_MAX } from '../src/look.ts';
import { createRecentCopies, type Peek } from '../src/recentCopies.ts';
import type { ServerMsg } from '../src/protocol.ts';

const temp = () => mkdtempSync(join(tmpdir(), 'dashy-ui-'));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(over: Partial<UiApiDeps> = {}) {
  const agentDir = temp(), filesDir = temp();
  const ran: { script: string; input: string }[] = [], done: string[] = [];
  // written without the flush to disk: it takes over a second on some machines (saveConfig has its own tests)
  const write = (c: unknown) => writeFileSync(join(agentDir, 'config.json'), JSON.stringify(c));
  write({ token: 'a'.repeat(32), port: 8787 });
  const config = loadOrCreateConfig(agentDir);
  const alerts = createAlerts({ name: 'PC', startId: 1, saveSettings: (s) => { config.alerts = s; write(config); } });
  const usualDir = filesDir;
  const store = nodeFileStore({ dir: filesDir, outDir: join(usualDir, 'To phone') });
  const pushed: ServerMsg[] = [];
  const link = createPhoneLink({ send: (_c, m) => pushed.push(m) });
  const xfer = createXfer({ store, room: () => store.room(), push: () => {}, announce: (m) => link.announce(m) });
  const picked: { files: string[]; folder: string | null } = { files: [], folder: null };
  let seq = 0, peek: Peek = { kind: 'none' };
  const copy = (p: Peek) => { peek = p; seq++; };
  const putBack: unknown[] = [];
  const copies = createRecentCopies({ source: { seq: async () => seq, peek: async () => peek, put: async (c) => { putBack.push(c.kind === 'text' ? c.text : c.png); } }, everyMs: 10 });
  const deps: UiApiDeps = {
    xfer, link, outbox: createOutbox(join(agentDir, 'outbox')), store, copies, photo: createPhoto(agentDir), usualDir,
    away: { status: () => 'off', set: (c) => done.push(`away ${JSON.stringify(c)}`), asking: () => null, answer: (id, allow) => done.push(`answer ${id} ${allow}`) },
    picker: { files: async () => picked.files, folder: async () => picked.folder }, widget: () => done.push('widget'),
    version: '1.2.3', name: 'PC', ip: '192.168.1.5', config, save: write, keys: createKeyring(config, () => deps.save(config)), rekey: () => done.push('rekey'),
    phones: () => 2,
    reading: () => ({ t: Date.now(), cpu: 5, cpuTemp: 50, gpu: null, gpuTemp: null, ram: 40, battery: { percent: 80, plugged: true } }),
    history: { get: () => ({ step: 240_000, points: [[1000, 5, 55, null, null, 40, 80, null]] }) },
    media: { read: async () => ({ key: 'k', title: 'Song', artist: 'Band', album: '', playing: true, position: 0, duration: 1 }) },
    files: createReceived({ dir: () => config.receivedDir ?? filesDir, run: async (script, _ms, input) => { ran.push({ script, input: input! }); return '{"ok":true}'; } }),
    startup: fakeStartup(), alerts, youtube: fakeYouTube({ onAccount: () => {} }),
    logFile: join(agentDir, 'rabtix.log'), show: () => done.push('show'), quit: () => done.push('quit'),
    ...over,
  };
  // a phone that can do these things
  const phone = (kind: 'app' | 'watch', can: string[]) => link.join({}, { kind, can, device: 'd1' });
  return { putBack, agentDir, filesDir, config, deps, ran, done, pushed, picked, copy, phone, xfer, link, store, api: createUiApi(deps) };
}

async function started(over: Partial<UiApiDeps> = {}) {
  const s = setup(over);
  const ui = (await startUiServer({ agentDir: s.agentDir, api: s.api }, 0))!;
  const origin = `http://127.0.0.1:${ui.port}`;
  // node:http, not fetch: it sends Host, Origin and ".." paths exactly as written
  const raw = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {}) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port: ui.port, path, method: o.method ?? 'GET', headers: o.headers }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }));
      });
      r.on('error', reject);
      r.end(o.body);
    });
  const post = async (path: string, body: unknown = {}) => JSON.parse((await raw(path, { method: 'POST', headers: { 'X-Rabtix-Key': ui.key }, body: JSON.stringify(body) })).body);
  const put = async (path: string, body: string | Buffer, headers: Record<string, string> = {}) => JSON.parse((await raw(path, { method: 'PUT', headers: { 'X-Rabtix-Key': ui.key, 'Content-Length': String(Buffer.byteLength(body)), ...headers }, body })).body);
  const state = async () => JSON.parse((await raw('/api/state', { headers: { 'X-Rabtix-Key': ui.key } })).body);
  return { ...s, ui, origin, raw, post, put, state };
}

test('no key, wrong key, wrong Host or foreign Origin: 403 and nothing happens', async () => {
  const s = await started();
  const token = s.config.token, K = { 'X-Rabtix-Key': s.ui.key };
  const bad: Record<string, string>[] = [
    {}, { 'X-Rabtix-Key': 'x'.repeat(s.ui.key.length) }, { 'X-Rabtix-Key': 'short' },
    { ...K, Host: `localhost:${s.ui.port}` }, { ...K, Host: `evil.example:${s.ui.port}` }, { ...K, Host: '127.0.0.1' },
    { ...K, Origin: 'http://evil.example' }, { ...K, Origin: 'null' },
  ];
  for (const headers of bad) {
    for (const path of ['/api/new-code', '/api/quit', '/api/show', '/api/code']) {
      const r = await s.raw(path, { method: 'POST', headers, body: '{}' });
      assert.equal(r.status, 403, `${path} ${JSON.stringify(headers)}`);
      assert.ok(!r.body.includes(token));
    }
    assert.equal((await s.raw('/api/state', { headers })).status, 403);
  }
  assert.equal((await s.raw('/', { headers: { Host: 'evil.example' } })).status, 403);
  await wait(150);
  assert.deepEqual(s.done, []);
  assert.equal(s.config.token, token);
  const ok = await s.raw('/api/state', { headers: { ...K, Origin: s.origin } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.equal(ok.headers['content-security-policy'], "default-src 'self'; img-src 'self' data: blob:; font-src 'self'");
  await s.ui.close();
});

test('only the page files and its fonts are served', async () => {
  const pageDir = temp();
  for (const f of ['index.html', 'app.css', 'app.js', 'secret.txt']) writeFileSync(join(pageDir, f), f);
  mkdirSync(join(pageDir, 'fonts'));
  writeFileSync(join(pageDir, 'fonts', 'barlow-latin-400-normal.woff2'), 'font');
  writeFileSync(join(pageDir, 'fonts', 'OFL.txt'), 'licence');
  const s = setup();
  const ui = (await startUiServer({ agentDir: s.agentDir, api: s.api, pageDir }, 0))!;
  const get = (path: string) => new Promise<{ status: number; body: string }>((resolve) => request({ host: '127.0.0.1', port: ui.port, path }, (res) => {
    let body = ''; res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode!, body }));
  }).end());
  assert.deepEqual(await get('/'), { status: 200, body: 'index.html' });
  assert.equal((await get('/app.css')).body, 'app.css');
  assert.equal((await get('/app.js')).body, 'app.js');
  assert.equal((await get('/fonts/barlow-400.woff2')).body, 'font');
  for (const p of ['/fonts/OFL.txt', '/fonts/../secret.txt', '/secret.txt', '/../config.json', '/..%2fconfig.json', '/app.js/../secret.txt', '/index.html', '/api', '/api/nope']) {
    assert.ok([403, 404].includes((await get(p)).status), p);
  }
  await ui.close();
});

test('ui.json holds port and key while listening; a taken port gives another; a second launch asks to show', async () => {
  const s = await started();
  const file = join(s.agentDir, 'ui.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { port: s.ui.port, key: s.ui.key });
  assert.equal(s.ui.url, `${s.origin}/#k=${s.ui.key}`);
  const other = setup();
  const second = (await startUiServer({ agentDir: other.agentDir, api: other.api }, s.ui.port))!;
  assert.notEqual(second.port, s.ui.port);
  assert.notEqual(second.key, s.ui.key);
  await second.close();
  assert.equal(await askToShow(s.agentDir), true);
  assert.deepEqual(s.done, ['show']);
  await s.ui.close();
  assert.equal(existsSync(file), false);
  assert.equal(await askToShow(s.agentDir), false);
});

test('state shape', async () => {
  const s = await started();
  writeFileSync(join(s.filesDir, 'a.pdf'), 'abc');
  await s.state();
  await wait(50);
  const st = await s.state();
  assert.deepEqual(Object.keys(st).sort(), ['away', 'background', 'can', 'clips', 'files', 'folderChanged', 'look', 'name', 'phones', 'playing', 'reading', 'ring', 'room', 'settings', 'temps', 'transfers', 'version', 'widget']);
  assert.deepEqual(st.reading, { cpu: 5, cpuTemp: 50, gpu: null, gpuTemp: null, ram: 40, battery: { percent: 80, plugged: true } });
  assert.deepEqual(st.temps, [{ t: 1000, cpu: 55 }]);
  assert.deepEqual(st.playing, { title: 'Song', artist: 'Band', status: 'playing' });
  assert.deepEqual([st.files[0].name, st.files[0].size, st.files[0].open], ['a.pdf', 3, true]);
  assert.deepEqual(st.settings.startup, { on: false, other: false });
  assert.equal(st.settings.alerts.hot.limit, 90);
  assert.equal(st.settings.browser, 'chrome');
  assert.deepEqual(st.settings.browsers.map((b: { id: string }) => b.id), ['chrome', 'edge']);
  await s.ui.close();
});

test('now playing is read only when the window asks, and an old answer is not shown', async () => {
  let reads = 0, t = 0;
  const s = setup({ now: () => t, media: { read: async () => { if (++reads > 1) await new Promise(() => {}); return { key: 'k', title: 'S', artist: '', album: '', playing: false, position: 0, duration: 1 }; } } });
  await wait(30);
  assert.equal(reads, 0);
  await s.api.state(); await wait(10);
  assert.equal((await s.api.state()).playing?.status, 'paused');
  t = 60_000;
  assert.equal((await s.api.state()).playing, null);
});

test('settings and quit', async () => {
  const s = await started();
  assert.deepEqual(await s.post('/api/startup', { on: true }), { ok: true, data: { on: true, other: false } });
  assert.equal((await s.post('/api/startup', { on: 'yes' })).ok, false);
  assert.equal((await s.post('/api/alerts', { patch: { hot: { limit: 80 } } })).data.hot.limit, 80);
  assert.equal((await s.post('/api/alerts', { patch: { hot: { limit: 999 } } })).error, "That limit isn't allowed.");
  assert.equal((await s.post('/api/browser', { id: 'edge' })).ok, true);
  assert.equal((await s.state()).settings.browser, 'edge');
  assert.equal((await s.post('/api/browser', { id: 'netscape' })).ok, false);
  assert.equal((await s.post('/api/log')).error, "There's no log yet.");
  writeFileSync(s.deps.logFile, 'x');
  assert.equal((await s.post('/api/log')).ok, true);
  assert.equal((await s.post('/api/quit')).ok, true);
  await wait(200);
  assert.deepEqual(s.done, ['quit']);
  await s.ui.close();
});

test('new code: saved, old token refused, new accepted, browser and alerts kept; a failed save keeps the old one', async () => {
  let fail = false, phone: Awaited<ReturnType<typeof startServer>>;
  const released: number[] = [];
  const base = setup();
  let ring!: ReturnType<typeof createKeyring>; // the window and the server share it
  const s = setup({
    save: (c) => { if (fail) throw new Error('disk full at /secret/path'); saveConfig(base.agentDir, c); },
    config: base.config, rekey: () => phone.rekey(),
  });
  ring = createKeyring(base.config, () => { if (fail) throw new Error('disk full at /secret/path'); saveConfig(base.agentDir, base.config); });
  s.deps.keys = ring;
  base.config.browser = 'edge';
  base.config.alerts = base.deps.alerts.set({ low: { limit: 30 } });
  const old = base.config.token;
  base.config.phones = settings(old).phones; // a phone that joined earlier
  phone = await startServer({ port: 0, keys: ring, intervalMs: 20, input: { fast() {}, release: async () => { released.push(1); } } as never, watch: { missed: () => [], status: () => ({ cpu: null, temp: null, battery: null, plugged: null }) } });
  const connect = (token: string, role?: string) => new Promise<{ ready: boolean; ws: WebSocket; closed: Promise<void> }>((resolve) => {
    const ws = new Phone(`ws://127.0.0.1:${phone.port}`, token);
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token, role })));
    ws.once('message', () => resolve({ ready: true, ws, closed }));
    ws.on('close', () => resolve({ ready: false, ws, closed }));
  });
  const a = await connect(old), w = await connect(old, 'watch');
  assert.ok(a.ready && w.ready);

  fail = true;
  await assert.rejects(async () => s.api.actions['/api/new-code']({}), { message: "Couldn't save the new code." });
  assert.equal(base.config.token, old);
  assert.equal(phone.phones(), 1);
  fail = false;

  const r = (await s.api.actions['/api/new-code']({})) as { svg: string; code: string };
  await a.closed; await w.closed;
  assert.equal(phone.phones(), 0);
  assert.ok(released.length > 0);
  const saved = loadOrCreateConfig(base.agentDir);
  assert.notEqual(saved.token, old);
  assert.equal(saved.browser, 'edge');
  assert.equal(saved.alerts!.low.limit, 30);
  assert.deepEqual(JSON.parse(r.code), { v: 2, url: 'ws://192.168.1.5:8787', secret: saved.pairSecret });
  assert.match(r.svg, /^<svg/);
  assert.equal((await connect(old)).ready, false);
  base.config.phones = settings(saved.token).phones; // the phone scans again
  const fresh = await connect(saved.token);
  assert.ok(fresh.ready);
  assert.deepEqual(await s.api.actions['/api/code']({}), r);
  fresh.ws.close();
  await phone.close();
});

test('received files: regular files only, newest first, at most 100', async () => {
  const s = setup();
  const d = s.filesDir;
  mkdirSync(join(d, 'To phone'));
  for (const n of ['.hidden', 'desktop.ini', 'dashy-000000000000000000000000.part', 'x.part']) writeFileSync(join(d, n), '');
  writeFileSync(join(d, 'old.txt'), '');
  utimesSync(join(d, 'old.txt'), 1, 1);
  symlinkSync(join(d, 'old.txt'), join(d, 'link.txt'));
  writeFileSync(join(d, 'new.txt'), '');
  assert.deepEqual((await s.deps.files.list()).map((f) => f.name), ['new.txt', 'old.txt']);
  for (let i = 0; i < 110; i++) writeFileSync(join(d, `f${i}.txt`), '');
  assert.equal((await s.deps.files.list()).length, 100);
});

test('files: programs are never opened; open and show pass the path on stdin only', async () => {
  const s = await started();
  const names = ['x.pdf.exe', 'run.lnk', 'a.bat', 'page.html', 'pic.svg', 'm.docm', 'noext', 'x.pdf & calc "q" \u0645\u0644\u0641.PDF'];
  for (const n of names) writeFileSync(join(s.filesDir, n), '');
  const files = (await s.state()).files as { id: string; name: string; open: boolean }[];
  const by = (n: string) => files.find((f) => f.name === n)!;
  for (const n of names.slice(0, -1)) {
    assert.equal(by(n).open, false, n);
    assert.equal((await s.post('/api/files/open', { id: by(n).id })).ok, false, n);
  }
  for (const id of ['nope', '../config.json', 'x.pdf.exe', undefined]) {
    assert.equal((await s.post('/api/files/open', { id })).ok, false);
    assert.equal((await s.post('/api/files/show', { id })).ok, false);
  }
  assert.equal(s.ran.length, 0);
  const good = by(names.at(-1)!);
  assert.equal(good.open, true);
  assert.equal((await s.post('/api/files/open', { id: good.id })).ok, true);
  assert.equal((await s.post('/api/files/show', { id: by('x.pdf.exe').id })).ok, true);
  const sent = s.ran.map((r) => ({ script: r.script, req: JSON.parse(Buffer.from(r.input.trim(), 'base64').toString('utf8')) }));
  assert.deepEqual(sent.map((x) => x.req), [{ op: 'open', path: join(s.filesDir, good.name) }, { op: 'show', path: join(s.filesDir, 'x.pdf.exe') }]);
  for (const x of sent) assert.equal(x.script, FILES_PS1);
  const cs = FILES_PS1.slice(FILES_PS1.indexOf('@"'), FILES_PS1.indexOf('\n"@'));
  assert.ok(cs.length > 100 && !/[$`]/.test(cs));
  await s.ui.close();
});

test('state tells a window to close, and a window can say goodbye', async () => {
  const said: string[] = [];
  const s = await started({ window: { seen: (id) => id === 'old', bye: (id) => said.push(id) } });
  const get = async (id: string) => JSON.parse((await s.raw('/api/state', { headers: { 'X-Rabtix-Key': s.ui.key, 'X-Rabtix-Window': id } })).body);
  assert.equal((await get('old')).closeWindow, true);
  assert.equal((await get('new')).closeWindow, undefined);
  await s.post('/api/bye', { id: 'old' });
  assert.deepEqual(said, ['old']);
  await s.ui.close();
});

const NEW_POSTS = ['send/pick', 'send/drop', 'send/drop/done', 'send/drop/cancel', 'transfers/answer', 'transfers/cancel', 'transfers/clear', 'link', 'ring',
  'clips/on', 'clips/send', 'clips/copy', 'clips/remove', 'clips/clear', 'folder/pick', 'folder/reset', 'look', 'photo/remove', 'widget'];
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test('every new route refuses no key, a wrong Host and a foreign Origin, PUT included', async () => {
  const s = await started();
  s.phone('app', ['xfer', 'sent']);
  const K = { 'X-Rabtix-Key': s.ui.key };
  const drop = (await s.post('/api/send/drop', { files: [{ name: 'a', size: 3 }] })).data.drop;
  const body = JSON.stringify({ on: true, url: 'https://example.com/', drop, theme: 'ice', files: [{ name: 'a', size: 1 }] });
  for (const headers of [{}, { ...K, Host: 'evil.example' }, { ...K, Origin: 'http://evil.example' }] as Record<string, string>[]) {
    for (const p of NEW_POSTS) assert.equal((await s.raw(`/api/${p}`, { method: 'POST', headers, body })).status, 403, p);
    assert.equal((await s.raw(`/api/send/drop/${drop}/0`, { method: 'PUT', headers: { ...headers, 'Content-Length': '3' }, body: 'abc' })).status, 403);
    assert.equal((await s.raw('/api/photo', { method: 'PUT', headers: { ...headers, 'Content-Length': String(JPEG.length) }, body: JPEG })).status, 403);
    assert.equal((await s.raw('/api/photo', { headers })).status, 403);
  }
  assert.deepEqual(s.done, []);
  assert.deepEqual(s.pushed, []);
  assert.equal(s.config.look, undefined);
  assert.equal(existsSync(join(s.agentDir, 'window-photo.jpg')), false);
  assert.equal((await s.post('/api/send/drop/done', { drop })).ok, false); // nothing arrived
  await s.ui.close();
});

test('drop: upload, check the length, offer; a phone reads it; bad paths are 404', async () => {
  const s = await started();
  assert.equal((await s.post('/api/send/drop', { files: [{ name: 'a', size: 3 }] })).error, 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.');
  s.phone('app', []);
  assert.equal((await s.post('/api/send/drop', { files: [{ name: 'a', size: 3 }] })).error, 'Update Rabtix on your phone first.');
  s.phone('app', ['xfer']);
  const drop = (await s.post('/api/send/drop', { files: [{ name: 'note.txt', size: 3 }] })).data.drop;
  for (const bad of [`${drop}/../0`, `../../config.json`, `${drop}/0/x`, `${drop}/..`]) {
    assert.equal((await s.raw(`/api/send/drop/${bad}`, { method: 'PUT', headers: { 'X-Rabtix-Key': s.ui.key, 'Content-Length': '3' }, body: 'abc' })).status, 404, bad);
  }
  assert.equal((await s.put(`/api/send/drop/${drop}/0`, 'ab')).ok, false);
  assert.equal((await s.put(`/api/send/drop/${drop}/0`, 'abcd')).ok, false);
  assert.equal((await s.put(`/api/send/drop/${drop}/0`, Buffer.alloc(3_000_000))).ok, false);
  assert.deepEqual(await s.put(`/api/send/drop/${drop}/0`, 'abc'), { ok: true });
  const { id } = (await s.post('/api/send/drop/done', { drop })).data;
  assert.equal(s.pushed.at(-1)!.type, 'offer');
  await s.xfer.handle('d1', 'Pixel', 'xfer.answer', { offerId: id, accept: true });
  const r = await s.xfer.handle('d1', 'Pixel', 'xfer.read', { offerId: id, file: 0, offset: 0, length: 3, saved: 0 }) as { data: string };
  assert.equal(Buffer.from(r.data, 'base64').toString(), 'abc');
  const t = (await s.state()).transfers[0];
  assert.deepEqual([t.id, t.dir, t.phone, t.state, t.total, t.files], [id, 'out', 'Pixel', 'running', 3, [{ name: 'note.txt', size: 3 }]]);
  await s.xfer.handle('d1', 'Pixel', 'xfer.got', { offerId: id, file: 0 });
  await wait(50);
  assert.equal(existsSync(join(s.agentDir, 'outbox', drop)), false); // deleted when the offer ends
  assert.equal((await s.post('/api/transfers/clear')).ok, true);
  assert.deepEqual((await s.state()).transfers, []);
  const second = (await s.post('/api/send/drop', { files: [{ name: 'a', size: 1 }] })).data.drop;
  assert.equal((await s.post('/api/send/drop/cancel', { drop: second })).ok, true);
  assert.equal(existsSync(join(s.agentDir, 'outbox', second)), false);
  await s.xfer.close(); await s.ui.close();
});

test('pick, answer and cancel; no answer holds a path', async () => {
  const s = await started();
  s.phone('app', ['xfer']);
  assert.deepEqual(await s.post('/api/send/pick'), { ok: true, data: { cancelled: true } });
  s.picked.files = [join(s.filesDir, 'gone.txt')];
  const gone = await s.post('/api/send/pick');
  assert.equal(gone.ok, false);
  assert.ok(!gone.error.includes(s.filesDir));
  writeFileSync(join(s.filesDir, 'x.txt'), 'x');
  s.picked.files = [join(s.filesDir, 'x.txt')];
  const { id } = (await s.post('/api/send/pick')).data;
  assert.equal((await s.post('/api/transfers/cancel', { id })).ok, true);
  await s.xfer.handle('d1', 'Pixel', 'xfer.offer', { offerId: 'b'.repeat(24), files: [{ name: 'p.jpg', size: 2 }] });
  assert.equal((await s.post('/api/transfers/answer', { id: 'b'.repeat(24), accept: 'yes' })).ok, false);
  assert.equal((await s.post('/api/transfers/answer', { id: 'b'.repeat(24), accept: true })).ok, true);
  const st = await s.state();
  assert.deepEqual(st.transfers.map((t: UiTransfer) => [t.dir, t.state]), [['in', 'running'], ['out', 'cancelled']]);
  assert.ok(!JSON.stringify([st.transfers, st.room, st.can]).includes(tmpdir()));
  await s.xfer.close(); await s.ui.close();
});

test('can, ring and links', async () => {
  const s = await started();
  let st = await s.state();
  assert.deepEqual(st.can, { files: false, link: false, ring: false, why: {
    files: 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.',
    link: 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.', ring: "Your phone isn't on this Wi-Fi right now." } });
  assert.equal((await s.post('/api/ring', { on: true })).ok, false);
  assert.equal((await s.post('/api/link', { url: 'https://example.com' })).ok, false);
  s.phone('app', ['sent', 'xfer']);
  assert.equal((await s.state()).can.why.ring, "On the phone, turn on Stay connected in the background in Settings.");
  s.phone('watch', ['ring']);
  st = await s.state();
  assert.equal(st.background, 1, 'a phone whose app is asleep still counts as there');
  assert.deepEqual(st.can, { files: true, link: true, ring: true, why: {} });
  assert.equal((await s.post('/api/link', { url: 'file:///etc/passwd' })).error, "That isn't a web link.");
  assert.equal((await s.post('/api/link', { url: 'https://example.com' })).ok, true);
  assert.equal((await s.post('/api/ring', { on: true })).ok, true);
  assert.equal((await s.state()).ring, 'ringing');
  await s.post('/api/ring', { on: false });
  assert.deepEqual(s.pushed.map((m) => m.type), ['sent', 'ring', 'ringStop']);
  await s.ui.close();
});

test('recent copies: on and off is saved; send, remove, clear', async () => {
  const s = await started();
  s.phone('app', ['sent', 'xfer']);
  assert.deepEqual((await s.state()).clips, { on: false, items: [] });
  await s.post('/api/clips/on', { on: true });
  assert.equal(loadOrCreateConfig(s.agentDir).recentCopies, true);
  await wait(40);
  s.copy({ kind: 'text', text: 'https://example.com/' + 'a'.repeat(400) }); await wait(40);
  s.copy({ kind: 'image', png: Buffer.from('png'), preview: 'data:image/jpeg;base64,AA==' }); await wait(40);
  const { items } = (await s.state()).clips;
  assert.deepEqual(items.map((i: { kind: string; text?: string; link?: boolean; preview?: string }) => [i.kind, i.text?.length, i.link, i.preview]),
    [['image', undefined, undefined, 'data:image/jpeg;base64,AA=='], ['text', 300, true, undefined]]);
  assert.equal((await s.post('/api/clips/send', { id: items[1].id })).ok, true);
  assert.equal(s.pushed.at(-1)!.type, 'sent');
  assert.equal((await s.post('/api/clips/send', { id: items[0].id })).ok, true);
  assert.equal((await s.state()).transfers[0].files[0].name, 'Copied picture.png');
  assert.equal((await s.post('/api/clips/send', { id: 'nope' })).ok, false);
  assert.equal((await s.post('/api/clips/copy', { id: items[1].id })).ok, true);
  assert.equal(s.putBack.at(-1), 'https://example.com/' + 'a'.repeat(400), 'whole, not the shortened text on show');
  assert.equal((await s.post('/api/clips/copy', { id: 'nope' })).ok, false);
  await s.post('/api/clips/remove', { id: items[0].id });
  assert.equal((await s.state()).clips.items.length, 1);
  await s.post('/api/clips/clear');
  await s.post('/api/clips/on', { on: false });
  assert.deepEqual((await s.state()).clips, { on: false, items: [] });
  await s.xfer.close(); await s.ui.close();
});

test('folder: pick, refused while files arrive, reset; a missing folder gives no room', async () => {
  const s = await started();
  const other = temp();
  assert.deepEqual(await s.post('/api/folder/pick'), { ok: true, data: { cancelled: true } });
  s.picked.folder = other;
  await s.xfer.handle('d1', 'Pixel', 'xfer.offer', { offerId: 'c'.repeat(24), files: [{ name: 'a', size: 1 }] });
  assert.equal((await s.post('/api/folder/pick')).error, 'Wait until the files have arrived, then change the folder.');
  assert.equal((await s.post('/api/folder/reset')).error, 'Wait until the files have arrived, then change the folder.');
  await s.xfer.cancel('c'.repeat(24));
  s.picked.folder = join(other, 'nope');
  assert.equal((await s.post('/api/folder/pick')).error, "Rabtix can't save into that folder. Pick another.");
  s.picked.folder = other;
  assert.equal((await s.post('/api/folder/pick')).ok, true);
  assert.equal(loadOrCreateConfig(s.agentDir).receivedDir, other);
  assert.deepEqual(readdirSync(other), []);
  assert.equal((await s.state()).folderChanged, true);
  rmSync(other, { recursive: true });
  assert.equal((await s.state()).room, null);
  await assert.rejects(s.xfer.handle('d1', 'Pixel', 'xfer.offer', { offerId: 'd'.repeat(24), files: [{ name: 'a', size: 1 }] }), /folder for received files isn't there/);
  assert.equal(existsSync(other), false);
  assert.equal((await s.post('/api/folder/reset')).ok, true);
  const st = await s.state();
  assert.equal(st.folderChanged, false);
  assert.ok(st.room.free > 0);
  await s.ui.close();
});

test('look, photo and widget', async () => {
  const s = await started();
  assert.deepEqual((await s.post('/api/look', { theme: 'violet', mode: 'dark' })).data, { theme: 'violet', mode: 'dark', photo: null });
  assert.deepEqual((await s.post('/api/look', { theme: 'neon', mode: 7, photo: 9 })).data, { theme: 'violet', mode: 'dark', photo: null });
  assert.equal((await s.raw('/api/photo', { headers: { 'X-Rabtix-Key': s.ui.key } })).status, 404);
  assert.equal((await s.put('/api/photo', Buffer.from('not a jpeg'))).ok, false);
  assert.equal((await s.put('/api/photo', Buffer.concat([JPEG, Buffer.alloc(PHOTO_MAX)]))).ok, false);
  const r = await s.put('/api/photo', JPEG);
  assert.equal(typeof r.data.photo, 'number');
  const got = await s.raw('/api/photo', { headers: { 'X-Rabtix-Key': s.ui.key } });
  assert.deepEqual([got.status, got.headers['content-type']], [200, 'image/jpeg']);
  rmSync(join(s.agentDir, 'window-photo.jpg'));
  assert.equal((await s.state()).look.photo, null);
  await s.put('/api/photo', JPEG);
  assert.equal((await s.post('/api/photo/remove')).data.photo, null);
  assert.equal((await s.post('/api/widget', { on: 'x' })).ok, false);
  assert.equal((await s.post('/api/widget', { on: true })).ok, true);
  assert.equal((await s.state()).widget, true);
  assert.deepEqual(s.done, ['widget']);
  await s.ui.close();
});

test('balloons: an offer opens the window when nobody is looking; saved files open on a click', async () => {
  const s = setup();
  const said: [string, string?][] = [], shown: (string | undefined)[] = [];
  let looking = false;
  const n = createNotices({ balloon: (text, tag) => { said.push([text, tag]); return true; }, show: (p) => shown.push(p), watched: () => looking, received: s.deps.files });
  const t = { id: 'a', dir: 'in', state: 'asking', phone: 'Pixel', count: 3, total: 1_288_490_189 } as UiTransfer;
  n.offer(t); n.offer(t);
  assert.equal(said.length, 1);
  assert.equal(said[0][0], 'Pixel wants to send 3 files (1.2 GB).');
  assert.deepEqual(shown, ['files']);
  looking = true;
  n.offer({ ...t, id: 'b', phone: '', count: 1, total: 10 });
  assert.equal(said[1][0], 'Your phone wants to send 1 file (10 B).');
  assert.equal(shown.length, 1);
  await n.click(said[0][1]!);
  assert.equal(shown.length, 2);
  for (const f of ['photo.jpg', 'x.exe']) writeFileSync(join(s.filesDir, f), 'x');
  n.saved(['photo.jpg']); n.saved(['x.exe']); n.saved(['x.exe', 'photo.jpg', 'x.exe']); n.opened('https://example.com/secret?q=1');
  assert.deepEqual(said.slice(2).map((x) => x[0]), ['Saved photo.jpg. Click to open it.', 'Saved x.exe. Click to see it in its folder.', 'Saved 3 files. Click to see them.', 'Opened example.com from your phone.']);
  for (const [, tag] of said.slice(2, 5)) { assert.match(tag!, /^[a-z0-9]{1,32}$/); await n.click(tag!); }
  await n.click('nothing');
  const ops = s.ran.map((r) => JSON.parse(Buffer.from(r.input.trim(), 'base64').toString()));
  assert.deepEqual(ops.map((o) => [o.op, o.path.split('/').pop()]), [['open', 'photo.jpg'], ['show', 'x.exe'], ['show', 'x.exe']]);
});

test('away from home: off to start with, two switches and an answer', async () => {
  const s = setup();
  assert.deepEqual((await s.api.state()).away, { on: false, ask: false, status: 'off', asking: null });
  await s.api.actions['/api/away']({ on: true });
  await s.api.actions['/api/away']({ ask: true });
  await s.api.actions['/api/away/answer']({ id: 'feedfacecafe', allow: false });
  assert.deepEqual(s.done, ['away {"on":true}', 'away {"ask":true}', 'answer feedfacecafe false']);
  for (const bad of [{}, { on: 'yes' }, { ask: 1 }]) assert.throws(() => s.api.actions['/api/away'](bad), /isn't valid/);
  assert.throws(() => s.api.actions['/api/away/answer']({ id: 'feedfacecafe' }), /isn't valid/);
});
