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
const transfer = (o) => ({ id: 't1', dir: 'out', phone: 'Pixel 8', state: 'running', files: [{ name: 'holiday video.mp4', size: 1_900_000_000 }], count: 1, total: 1_900_000_000, done: 800_000_000, rate: 18_900_000, left: 110, ...o });
const offer = () => transfer({ id: 'o1', dir: 'in', state: 'asking', count: 12, total: 48_000_000, done: 0, secondsLeft: 87,
  files: [{ name: 'IMG_2041.jpg', size: 4_100_000 }, { name: 'تقرير <b>x</b> with a very long name that has to wrap somewhere sensible and keep going.pdf', size: 90_000 }, { name: 'notes.txt', size: 900 }] });
const looks = { theme: 'mint', mode: 'system', photo: null };
const full = () => ({
  room: { drive: 'C:', folder: 'Downloads\\Rabtix', free: 90194313216 }, can: { files: true, link: true, ring: true, why: {} }, ring: 'off', look: { ...looks }, widget: true, folderChanged: false, away: { on: true, ask: false, status: 'ready', asking: null },
  transfers: [transfer({}), transfer({ id: 't2', state: 'failed', error: "Your phone doesn't have enough free space for that." }), transfer({ id: 't3', dir: 'in', state: 'done', done: 1_900_000_000 })],
  clips: { on: true, items: [{ id: 'c1', at: Date.now() - 60000, kind: 'text', text: 'https://example.com/a/very/long/address?with=things', link: true }, { id: 'c2', at: Date.now() - 120000, kind: 'image', preview: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22180%22 height=%2290%22%3E%3Crect width=%22180%22 height=%2290%22 fill=%22%23789%22/%3E%3C/svg%3E' }] },
  version: '0.12.0', name: 'LAPTOP-7', phones: 1, background: 1,
  reading: { cpu: 18, cpuTemp: 62, gpu: 7, gpuTemp: 54, ram: 41, battery: { percent: 78, plugged: false } },
  temps, playing: { title: 'Weightless', artist: 'Marconi Union', status: 'playing' },
  files: [
    { id: '1', name: 'holiday photo.jpg', size: 3_400_000, at: now - 600000, open: true },
    { id: '2', name: 'a.pdf.exe', size: 90_000, at: now - 3600000, open: false },
    { id: '3', name: 'تقرير "نهائي" & <b>draft</b> with a very long name that has to wrap somewhere sensible.pdf', size: 512, at: now - 2 * 86400000, open: true },
  ],
  settings: { startup: { on: true, other: false }, alerts: { hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: false, limit: 100 }, power: { on: true }, hidden: { on: true } },
    browser: 'chrome', browsers: [{ id: 'chrome', name: 'Google Chrome' }, { id: 'edge', name: 'Microsoft Edge' }] },
});
const empty = () => ({ ...full(), background: 0, transfers: [], clips: { on: false, items: [] }, can: { files: false, link: false, ring: false, why: { files: 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.', link: 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.', ring: 'On the phone, turn on Stay connected in the background in Settings.' } }, phones: 0, reading: null, temps: [], playing: null, files: [] });

let state = full(), down = false, photo = null;
const posts = [];
const server = createServer(async (req, res) => {
  const headers = { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; font-src 'self'" };
  const send = (status, type, body) => { res.writeHead(status, { ...headers, 'Content-Type': type }); res.end(body); };
  const name = { '/': 'index.html', '/app.css': 'app.css', '/app.js': 'app.js' }[req.url];
  if (name) return send(200, { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' }[name.split('.')[1]], await readFile(new URL(name, page_)));
  const font = /^\/fonts\/(barlow(?:-condensed)?)-(\d00)\.woff2$/.exec(req.url);
  if (font) return send(200, 'font/woff2', await readFile(new URL(`fonts/${font[1]}-latin-${font[2]}-normal.woff2`, page_)));
  if (req.headers['x-rabtix-key'] !== KEY) return send(403, 'application/json', '{}');
  if (down) return req.socket.destroy();
  if (req.url === '/api/photo' && req.method === 'GET') return send(200, 'image/jpeg', photo);
  if (req.url === '/api/photo' && req.method === 'PUT') {
    const parts = [];
    for await (const c of req) parts.push(c);
    photo = Buffer.concat(parts);
    state.look = { ...state.look, photo: (state.look.photo ?? 0) + 1 };
    return send(200, 'application/json', JSON.stringify({ ok: true, data: state.look }));
  }
  if (req.method === 'GET') return send(200, 'application/json', JSON.stringify(state));
  let body = '';
  for await (const c of req) body += c;
  posts.push([req.url.slice(5), JSON.parse(body)]);
  if (req.url === '/api/look') { state.look = { ...state.look, ...JSON.parse(body) }; return send(200, 'application/json', JSON.stringify({ ok: true, data: state.look })); }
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
// Phones has no button in the top bar: it is reached from the picture of the phone, or from Settings.
const nav = async (page, name) => {
  if (name !== 'Phones') return page.getByRole('navigation').getByRole('button', { name }).click();
  await nav(page, 'Settings');
  await page.getByRole('button', { name: 'Show phones' }).click();
};
const connected = (page) => page.locator('#phone-state').getByText('Connected', { exact: true }).waitFor();

for (const [w, h] of [[900, 600], [1400, 900]]) {
  for (const scheme of ['light', 'dark']) {
    const shot = (page, name) => page.screenshot({ path: `${out}/${w}x${h}-${scheme}-${name}.png`, animations: 'disabled' });
    state = full();
    let page = await open({ width: w, height: h }, scheme);
    await connected(page);
    assert.equal(new URL(page.url()).hash, '', 'the key leaves the address bar');
    assert.ok(await page.evaluate(() => document.fonts.check('600 16px Barlow') && document.fonts.check('700 40px "Barlow Condensed"')), 'the bundled fonts load');
    await shot(page, 'overview');
    await page.getByRole('button', { name: 'Send a link' }).click();
    await shot(page, 'link');
    await page.keyboard.press('Escape');
    await nav(page, 'Phones');
    await shot(page, 'phones-hidden');
    await page.getByRole('button', { name: 'Show code' }).click();
    await page.locator('#qr').waitFor();
    await shot(page, 'phones-code');
    await nav(page, 'Files');
    assert.equal(await page.locator('#code').inputValue(), '', 'the code is gone after leaving');
    assert.equal(await page.locator('#files li b b').count(), 0, 'names are text, not markup');
    await shot(page, 'files');
    await nav(page, 'Copies');
    await shot(page, 'copies');
    await nav(page, 'Settings');
    await shot(page, 'settings');
    await nav(page, 'Phones');
    await page.getByRole('button', { name: 'Disconnect all phones and make a new code' }).click();
    await shot(page, 'phones-confirm');
    await page.keyboard.press('Escape');
    await nav(page, 'Home');
    down = true;
    await page.getByText("Rabtix isn't running.").waitFor();
    await shot(page, 'offline');
    down = false;
    await page.context().close();

    state = empty();
    page = await open({ width: w, height: h }, scheme);
    await page.locator('#qr').waitFor();
    await shot(page, 'first-run');
    for (const [name, label] of [['Home', 'empty-overview'], ['Files', 'empty-files'], ['Copies', 'empty-copies']]) { await nav(page, name); await shot(page, label); }
    await page.context().close();

    page = await open({ width: w, height: h }, scheme, '');
    await page.getByText('Open Rabtix from the icon beside the clock.').waitFor();
    await shot(page, 'locked');
    await page.context().close();
  }
}

// Home in each state, also at the largest size
const long = 'تقرير نهائي with a very long name that has to wrap somewhere sensible and keep going and going.pdf';
const states = {
  'out': () => full(),
  'in': () => ({ ...full(), transfers: [transfer({ dir: 'in', done: 1_400_000_000 }), transfer({ id: 't4' }), transfer({ id: 't5', state: 'waiting' })] }),
  'long-name': () => ({ ...full(), room: { drive: 'D:', folder: 'Users\\someone\\A very long folder name\\Another one\\Rabtix', free: 1e9 }, playing: { title: long, artist: long, status: 'paused' },
    transfers: [transfer({ phone: 'محمد Galaxy S24 Ultra of a very long name', files: [{ name: long, size: 9 }] })] }),
  'offer': () => ({ ...full(), transfers: [offer()] }),
  'idle': () => ({ ...full(), transfers: [], reading: { cpu: 18, cpuTemp: null, gpu: null, gpuTemp: null, battery: null } }),
  background: () => ({ ...full(), transfers: [], phones: 0, background: 1, phoneName: 'OPPO Reno8' }),
  'two-phones': () => ({ ...full(), transfers: [], phones: 2 }),
  'no-phone': () => empty(),
  'ringing': () => ({ ...full(), ring: 'ringing', can: { files: false, link: false, ring: true, why: { files: 'Update Rabtix on your phone first.', link: 'Update Rabtix on your phone first.' } } }),
};
for (const [w, h] of [[900, 600], [1100, 680], [1920, 1080]]) {
  for (const [name, make] of Object.entries(states)) {
    state = make();
    const page = await open({ width: w, height: h }, 'dark', `#k=${KEY}/link`);
    await page.locator('#link-form').waitFor();
    await page.locator('#link-close').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/home-${w}-${name}.png` });
    assert.ok(await page.evaluate(() => { const m = document.querySelector('main'); return m.scrollWidth <= m.clientWidth && (innerWidth < 900 || m.scrollHeight <= m.clientHeight); }), `home fits: ${w} ${name}`);
    await page.context().close();
  }
}
// opened at a place while already open, and an arrival
state = full();
const at = await open({ width: 1100, height: 680 }, 'dark');
await connected(at);
await at.evaluate(() => { location.hash = '#phones'; });
await at.getByRole('button', { name: 'Show code' }).or(at.locator('#qr')).first().waitFor();
await at.evaluate(() => { location.hash = '#link'; });
await at.locator('#link').waitFor();
assert.equal(await at.evaluate(() => location.hash + document.activeElement.id), 'link');
state.transfers = [transfer({ state: 'done', done: 1_900_000_000 })];
await at.getByText('Sent', { exact: true }).first().waitFor();
await at.waitForTimeout(250);
await at.screenshot({ path: `${out}/home-1100-arrived.png` });
await at.context().close();

// behaviour
state = empty();
posts.length = 0;
const page = await open({ width: 900, height: 600 }, 'light');
await page.locator('#qr').waitFor();
state = full();
await connected(page);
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
await page.getByRole('button', { name: 'Quit Rabtix' }).click();
await page.locator('#confirm-yes').click();
await page.getByText('Rabtix has quit.').waitFor();
assert.deepEqual(posts.filter(([p]) => p !== 'code'), [
  ['alerts', { patch: { hot: { limit: 85 } } }], ['alerts', { patch: { charged: { on: true } } }], ['browser', { id: 'edge' }],
  ['files/open', { id: '1' }], ['quit', {}],
]);
const wrong = await open({ width: 900, height: 600 }, 'light', '#k=wrong');
await wrong.getByText('Open Rabtix from the icon beside the clock.').waitFor();

// Contrast, measured: every line of text against the worst pixel behind it, with the text itself made see-through.
async function contrast(page, label) {
  await page.waitForTimeout(700); // motion over
  const texts = await page.evaluate(() => {
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const e = n.parentElement;
      if (!n.textContent.trim() || e.closest(':disabled, [hidden], option, select, dialog:not([open])')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        const top = document.elementFromPoint(x, y);
        if (r.width > 4 && r.height > 4 && top && (e === top || e.contains(top)) && r.bottom <= innerHeight) out.push({ x: r.x, y: r.y, w: r.width, h: r.height, color: getComputedStyle(e).color, text: n.textContent.trim().slice(0, 30) });
      }
    }
    return out;
  });
  const bare = await page.addStyleTag({ content: '* { color: transparent !important; text-shadow: none !important; caret-color: transparent !important; } ::placeholder { color: transparent !important; }' }).catch(() => null);
  if (!bare) await page.evaluate(() => { const s = new CSSStyleSheet(); s.replaceSync('* { color: transparent !important; }'); document.adoptedStyleSheets = [s]; });
  const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  await bare?.evaluate((e) => e.remove());
  await page.evaluate(() => { document.adoptedStyleSheets = []; });
  const worst = await meter.evaluate(async ({ png, texts }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const lum = (r, gr, b) => 0.2126 * lin(r) + 0.7152 * lin(gr) + 0.0722 * lin(b);
    let low = { ratio: 99 };
    for (const t of texts) {
      const [r, gr, b] = t.color.match(/[\d.]+/g).map(Number);
      const fg = lum(r, gr, b);
      const px = g.getImageData(t.x, t.y, Math.max(1, t.w), Math.max(1, t.h)).data;
      for (let i = 0; i < px.length; i += 16) {
        const bg = lum(px[i], px[i + 1], px[i + 2]);
        const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
        if (ratio < low.ratio) low = { ratio, text: t.text };
      }
    }
    return low;
  }, { png, texts });
  measured.push([label, worst.ratio]);
  if (worst.ratio < 4.5) errors.push(`contrast ${worst.ratio.toFixed(2)} in ${label}: ${worst.text}`);
}

// bypassCSP only so that the measuring style can be added; the runs above keep the page's CSP
const meter = await browser.newPage();
const measured = [];
const picture = (kind) => meter.evaluate((kind) => {
  const c = document.createElement('canvas');
  c.width = 1600; c.height = 1000;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 1600, 1000);
  if (kind === 'busy') for (let i = 0; i < 1500; i++) { g.fillStyle = `hsl(${(i * 47) % 360} 90% ${30 + (i % 7) * 10}%)`; g.fillRect((i * 137) % 1600, (i * 89) % 1000, 30 + (i % 90), 20 + (i % 60)); }
  return c.toDataURL('image/png').split(',')[1];
}, kind);
const themed = async (w, h) => {
  const context = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + `#k=${KEY}`);
  await connected(page);
  return page;
};
const PAGES = ['Home', 'Phones', 'Files', 'Copies', 'Settings'];
async function tour(page, tag) {
  for (const name of PAGES) {
    await nav(page, name);
    await page.screenshot({ path: `${out}/${tag}-${name.toLowerCase()}.png` });
    await contrast(page, `${tag}-${name}`);
  }
}
for (const theme of ['mint', 'sand', 'violet', 'ice']) {
  for (const mode of ['light', 'dark']) {
    state = full();
    state.look = { theme, mode, photo: null };
    state.ring = 'ringing';
    const page = await themed(900, 600);
    await tour(page, `${theme}-${mode}`);
    state.transfers = [offer(), ...state.transfers];
    await page.locator('.offer').waitFor();
    await nav(page, 'Files');
    await page.screenshot({ path: `${out}/${theme}-${mode}-offer.png` });
    await contrast(page, `${theme}-${mode}-offer`);
    await page.context().close();
  }
}
for (const kind of ['white', 'busy']) {
  for (const [w, h] of [[900, 600], [1400, 900]]) {
    state = full();
    state.transfers = [offer(), ...state.transfers];
    const page = await themed(w, h);
    await nav(page, 'Settings');
    await page.locator('#photo-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(await picture(kind), 'base64') });
    await page.locator('#wall:not([hidden])').waitFor();
    await tour(page, `photo-${kind}-${w}`);
    await page.context().close();
  }
}
// the drop area, and copies being made ready
state = full();
const dp = await themed(900, 600);
await dp.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'a.txt')); dispatchEvent(new DragEvent('dragover', { dataTransfer: d, cancelable: true })); });
await dp.screenshot({ path: `${out}/dropzone.png` });
await dp.context().close();
console.log('lowest contrast measured:', Math.min(...measured.map((m) => m[1])).toFixed(2), 'over', measured.length, 'views');

await browser.close();
server.close();
assert.deepEqual(errors, []);
console.log('ui shots and checks: ok, in ' + out);
