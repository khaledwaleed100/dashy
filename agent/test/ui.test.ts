import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createUiApi, type UiApiDeps } from '../src/ui/api.ts';
import { askToShow, startUiServer } from '../src/ui/server.ts';
import { createReceived, FILES_PS1 } from '../src/ui/files.ts';
import { loadOrCreateConfig, saveConfig } from '../src/config.ts';
import { startServer } from '../src/server.ts';
import { createAlerts } from '../src/alerts.ts';
import { fakeStartup } from '../src/startup.ts';
import { fakeYouTube } from '../src/fakeYouTube.ts';

const temp = () => mkdtempSync(join(tmpdir(), 'dashy-ui-'));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(over: Partial<UiApiDeps> = {}) {
  const agentDir = temp(), filesDir = temp();
  const ran: { script: string; input: string }[] = [], done: string[] = [];
  const config = loadOrCreateConfig(agentDir);
  const alerts = createAlerts({ name: 'PC', startId: 1, saveSettings: (s) => { config.alerts = s; saveConfig(agentDir, config); } });
  const deps: UiApiDeps = {
    version: '1.2.3', name: 'PC', ip: '192.168.1.5', config, save: (c) => saveConfig(agentDir, c), rekey: (t) => done.push(`rekey ${t}`),
    phones: () => 2,
    reading: () => ({ t: Date.now(), cpu: 5, cpuTemp: 50, gpu: null, gpuTemp: null, ram: 40, battery: { percent: 80, plugged: true } }),
    history: { get: () => ({ step: 240_000, points: [[1000, 5, 55, null, null, 40, 80, null]] }) },
    media: { read: async () => ({ key: 'k', title: 'Song', artist: 'Band', album: '', playing: true, position: 0, duration: 1 }) },
    files: createReceived({ dir: filesDir, run: async (script, _ms, input) => { ran.push({ script, input: input! }); return '{"ok":true}'; } }),
    startup: fakeStartup(), alerts, youtube: fakeYouTube({ onAccount: () => {} }),
    logFile: join(agentDir, 'dashy.log'), show: () => done.push('show'), quit: () => done.push('quit'),
    ...over,
  };
  return { agentDir, filesDir, config, deps, ran, done, api: createUiApi(deps) };
}

async function started(over: Partial<UiApiDeps> = {}) {
  const s = setup(over);
  const ui = (await startUiServer({ agentDir: s.agentDir, api: s.api }, 0))!;
  const origin = `http://127.0.0.1:${ui.port}`;
  // node:http, not fetch: it sends Host, Origin and ".." paths exactly as written
  const raw = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port: ui.port, path, method: o.method ?? 'GET', headers: o.headers }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }));
      });
      r.on('error', reject);
      r.end(o.body);
    });
  const post = async (path: string, body: unknown = {}) => JSON.parse((await raw(path, { method: 'POST', headers: { 'X-Dashy-Key': ui.key }, body: JSON.stringify(body) })).body);
  const state = async () => JSON.parse((await raw('/api/state', { headers: { 'X-Dashy-Key': ui.key } })).body);
  return { ...s, ui, origin, raw, post, state };
}

test('no key, wrong key, wrong Host or foreign Origin: 403 and nothing happens', async () => {
  const s = await started();
  const token = s.config.token, K = { 'X-Dashy-Key': s.ui.key };
  const bad: Record<string, string>[] = [
    {}, { 'X-Dashy-Key': 'x'.repeat(s.ui.key.length) }, { 'X-Dashy-Key': 'short' },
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
  assert.equal(ok.headers['content-security-policy'], "default-src 'self'; img-src 'self' data:");
  await s.ui.close();
});

test('only the three page files are served', async () => {
  const pageDir = temp();
  for (const f of ['index.html', 'app.css', 'app.js', 'secret.txt']) writeFileSync(join(pageDir, f), f);
  const s = setup();
  const ui = (await startUiServer({ agentDir: s.agentDir, api: s.api, pageDir }, 0))!;
  const get = (path: string) => new Promise<{ status: number; body: string }>((resolve) => request({ host: '127.0.0.1', port: ui.port, path }, (res) => {
    let body = ''; res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode!, body }));
  }).end());
  assert.deepEqual(await get('/'), { status: 200, body: 'index.html' });
  assert.equal((await get('/app.css')).body, 'app.css');
  assert.equal((await get('/app.js')).body, 'app.js');
  for (const p of ['/secret.txt', '/../config.json', '/..%2fconfig.json', '/app.js/../secret.txt', '/index.html', '/api', '/api/nope']) {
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
  assert.deepEqual(Object.keys(st).sort(), ['files', 'name', 'phones', 'playing', 'reading', 'settings', 'temps', 'version']);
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
  const s = setup({
    save: (c) => { if (fail) throw new Error('disk full at /secret/path'); saveConfig(base.agentDir, c); },
    config: base.config, rekey: (t) => phone.rekey(t),
  });
  base.config.browser = 'edge';
  base.config.alerts = base.deps.alerts.set({ low: { limit: 30 } });
  const old = base.config.token;
  phone = await startServer({ port: 0, token: old, intervalMs: 20, input: { fast() {}, release: async () => { released.push(1); } } as never, watch: { missed: () => [], status: () => ({ cpu: null, temp: null, battery: null, plugged: null }) } });
  const connect = (token: string, role?: string) => new Promise<{ ready: boolean; ws: WebSocket; closed: Promise<void> }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${phone.port}`);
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
  assert.deepEqual(JSON.parse(r.code), { url: 'ws://192.168.1.5:8787', token: saved.token });
  assert.match(r.svg, /^<svg/);
  assert.equal((await connect(old)).ready, false);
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
  const get = async (id: string) => JSON.parse((await s.raw('/api/state', { headers: { 'X-Dashy-Key': s.ui.key, 'X-Dashy-Window': id } })).body);
  assert.equal((await get('old')).closeWindow, true);
  assert.equal((await get('new')).closeWindow, undefined);
  await s.post('/api/bye', { id: 'old' });
  assert.deepEqual(said, ['old']);
  await s.ui.close();
});
