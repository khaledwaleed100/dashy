// Screenshots of the laptop window against a stub API, with a few behaviour checks on the way.
// Run: node e2e/ui-shots.mjs [folder]   (needs Playwright installed globally; NODE_PATH=$(npm root -g) if it isn't found)
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(execSync('npm root -g').toString().trim() + '/playwright')); }

const page_ = new URL('../src/ui/page/', import.meta.url);
const out = process.argv[2] ?? 'ui-shots';
const KEY = 'testkey';
const code = JSON.stringify({ url: 'ws://192.168.1.23:8787', token: '0123456789abcdef0123456789abcdef' });
const svg = await QRCode.toString(code, { type: 'svg', margin: 2 });
const now = Date.now();
const temps = [];
for (let m = 1439; m >= 0; m--) {
  if (m > 700 && m < 900) continue; // asleep: a gap
  temps.push({ t: now - m * 60000, cpu: Math.round(58 + 7 * Math.sin(m / 47) + (m > 240 && m < 360 ? 33 : 0)) });
}
const full = () => ({
  version: '0.12.0', name: 'LAPTOP-7', phones: 1,
  reading: { cpu: 18, cpuTemp: 62, gpu: 7, gpuTemp: 54, ram: 41, battery: { percent: 78, plugged: false } },
  temps, playing: { title: 'Weightless', artist: 'Marconi Union', status: 'playing' },
  files: [
    { id: '1', name: 'holiday photo.jpg', size: 3_400_000, at: now - 600000, open: true },
    { id: '2', name: 'a.pdf.exe', size: 90_000, at: now - 3600000, open: false },
    { id: '3', name: 'تقرير "نهائي" & <b>draft</b> with a very long name that has to wrap somewhere sensible.pdf', size: 512, at: now - 2 * 86400000, open: true },
  ],
  settings: { startup: { on: true, other: false }, alerts: { hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: false, limit: 100 }, power: { on: true } },
    browser: 'chrome', browsers: [{ id: 'chrome', name: 'Google Chrome' }, { id: 'edge', name: 'Microsoft Edge' }] },
});
const empty = () => ({ ...full(), phones: 0, reading: null, temps: [], playing: null, files: [] });

let state = full(), down = false;
const posts = [];
const server = createServer(async (req, res) => {
  const headers = { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:" };
  const send = (status, type, body) => { res.writeHead(status, { ...headers, 'Content-Type': type }); res.end(body); };
  const name = { '/': 'index.html', '/app.css': 'app.css', '/app.js': 'app.js' }[req.url];
  if (name) return send(200, { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' }[name.split('.')[1]], await readFile(new URL(name, page_)));
  if (req.headers['x-dashy-key'] !== KEY) return send(403, 'application/json', '{}');
  if (down) return req.socket.destroy();
  if (req.method === 'GET') return send(200, 'application/json', JSON.stringify(state));
  let body = '';
  for await (const c of req) body += c;
  posts.push([req.url.slice(5), JSON.parse(body)]);
  send(200, 'application/json', JSON.stringify({ ok: true, ...(req.url.endsWith('code') ? { data: { svg, code } } : {}) }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const errors = [];

async function open(viewport, colorScheme, hash = `#k=${KEY}`) {
  const context = await browser.newContext({ viewport, colorScheme });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(url + hash);
  return page;
}
const nav = (page, name) => page.getByRole('navigation').getByRole('button', { name }).click();

for (const [w, h] of [[900, 600], [1400, 900]]) {
  for (const scheme of ['light', 'dark']) {
    const shot = (page, name) => page.screenshot({ path: `${out}/${w}x${h}-${scheme}-${name}.png` });
    state = full();
    let page = await open({ width: w, height: h }, scheme);
    await page.getByText('Your phone is connected').waitFor();
    assert.equal(new URL(page.url()).hash, '', 'the key leaves the address bar');
    await shot(page, 'overview');
    await nav(page, 'Phones');
    await shot(page, 'phones-hidden');
    await page.getByRole('button', { name: 'Show code' }).click();
    await page.locator('#qr').waitFor();
    await shot(page, 'phones-code');
    await nav(page, 'Files');
    assert.equal(await page.locator('#code').inputValue(), '', 'the code is gone after leaving');
    assert.equal(await page.locator('#files li b b').count(), 0, 'names are text, not markup');
    await shot(page, 'files');
    await nav(page, 'Settings');
    await shot(page, 'settings');
    await nav(page, 'Phones');
    await page.getByRole('button', { name: 'Disconnect all phones and make a new code' }).click();
    await shot(page, 'phones-confirm');
    await page.keyboard.press('Escape');
    await nav(page, 'Overview');
    down = true;
    await page.getByText("Dashy isn't running.").waitFor();
    await shot(page, 'offline');
    down = false;
    await page.context().close();

    state = empty();
    page = await open({ width: w, height: h }, scheme);
    await page.locator('#qr').waitFor();
    await shot(page, 'first-run');
    for (const [name, label] of [['Overview', 'empty-overview'], ['Files', 'empty-files']]) { await nav(page, name); await shot(page, label); }
    await page.context().close();

    page = await open({ width: w, height: h }, scheme, '');
    await page.getByText('Open Dashy from the icon beside the clock.').waitFor();
    await shot(page, 'locked');
    await page.context().close();
  }
}

// behaviour
state = empty();
posts.length = 0;
const page = await open({ width: 900, height: 600 }, 'light');
await page.locator('#qr').waitFor();
state = full();
await page.getByText('Your phone is connected').waitFor();
await nav(page, 'Settings');
const limit = page.getByLabel('Hot limit in degrees');
await limit.fill('8');
await page.waitForTimeout(2500);
assert.equal(await limit.inputValue(), '8', 'a poll leaves a half-typed limit alone');
await limit.fill('85');
await limit.press('Tab');
await page.getByRole('switch', { name: 'Battery is charged' }).press('Space');
await page.getByLabel('Browser for YouTube').selectOption('edge');
await nav(page, 'Files');
await page.getByRole('button', { name: 'Open: holiday photo.jpg' }).press('Enter');
assert.equal(await page.getByRole('button', { name: 'Open: a.pdf.exe' }).count(), 0);
await nav(page, 'Settings');
await page.getByRole('button', { name: 'Quit Dashy' }).click();
await page.locator('#confirm-yes').click();
await page.getByText('Dashy has quit.').waitFor();
assert.deepEqual(posts.filter(([p]) => p !== 'code'), [
  ['alerts', { patch: { hot: { limit: 85 } } }], ['alerts', { patch: { charged: { on: true } } }], ['browser', { id: 'edge' }],
  ['files/open', { id: '1' }], ['quit', {}],
]);
const wrong = await open({ width: 900, height: 600 }, 'light', '#k=wrong');
await wrong.getByText('Open Dashy from the icon beside the clock.').waitFor();

await browser.close();
server.close();
assert.deepEqual(errors, []);
console.log('ui shots and checks: ok, in ' + out);
