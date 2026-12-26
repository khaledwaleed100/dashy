// Contrast over the owner's photo, in the real app: a bright disc on dark, a bright half and a sharp-edged busy photo,
// at blur 0, 6 and 24, upright and turned. Every pixel counts: text can end up over any of them.
// Usage: npx ng build && npm run check:photo. PHOTO_SHOTS=<folder> also saves the pictures.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist/app/browser');
const SHOTS = process.env.PHOTO_SHOTS;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
function loadPlaywright() {
  try { return createRequire(import.meta.url)('playwright'); } catch {}
  return createRequire(join(process.execPath, '../../lib/node_modules/'))('playwright');
}
if (!existsSync(join(DIST, 'index.html'))) { console.error('No build found. Run: npx ng build'); process.exit(2); }
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html>'); return; }
  const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
  if (!file.startsWith(DIST + sep) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// Stored as the app stores it (photo-store.ts, bg-prefs.ts).
const seed = ({ kind, blur, darken }) => (async () => {
  const c = document.createElement('canvas'); c.width = 1600; c.height = 1000;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0d18'; g.fillRect(0, 0, 1600, 1000);
  if (kind === 'disc') { g.fillStyle = '#fff'; g.beginPath(); g.arc(800, 420, 90, 0, 7); g.fill(); }
  if (kind === 'half') { g.fillStyle = '#eef6ff'; g.fillRect(0, 0, 1600, 500); g.fillStyle = '#1c3320'; g.fillRect(0, 500, 1600, 500); }
  if (kind === 'busy') {
    let n = 7; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) { g.fillStyle = `hsl(${rnd() * 360} ${60 + rnd() * 40}% ${10 + rnd() * 90}%)`; g.fillRect(rnd() * 1600, rnd() * 1000, 8 + rnd() * 90, 8 + rnd() * 90); }
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  const db = await new Promise((r) => { const o = indexedDB.open('dashy', 1); o.onupgradeneeded = () => o.result.createObjectStore('bg'); o.onsuccess = () => r(o.result); });
  await new Promise((r) => { const t = db.transaction('bg', 'readwrite'); t.objectStore('bg').put(blob, 'photo'); t.oncomplete = r; });
  db.close();
  localStorage.setItem('pairing', JSON.stringify({ url: 'ws://127.0.0.1:1', id: '0123456789ab', key: 'f'.repeat(64) }));
  localStorage.setItem('bg-v1', JSON.stringify({ v: 2, photo: true, blur, darken, photoAccents: true }));
})();

const worst = async (page) => {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (png) => {
    const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const L = (r, g2, b) => 0.2126 * f(r) + 0.7152 * f(g2) + 0.0722 * f(b);
    let top = 0; for (let i = 0; i < d.length; i += 4) top = Math.max(top, L(d[i], d[i + 1], d[i + 2]));
    const cs = getComputedStyle(document.documentElement), out = {};
    for (const name of ['--text', '--dim', '--hot', '--alert', '--mint-text']) {
      g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; const e = document.createElement('i'); e.style.color = `var(${name})`; document.body.append(e);
      g.fillStyle = getComputedStyle(e).color; e.remove(); g.fillRect(0, 0, 1, 1);
      const p = g.getImageData(0, 0, 1, 1).data; out[name] = (L(p[0], p[1], p[2]) + 0.05) / (top + 0.05);
    }
    return out;
  }, png);
};

const browser = await loadPlaywright().chromium.launch();
let bad = 0;
try {
  for (const kind of ['disc', 'half', 'busy']) for (const blur of [0, 6, 24]) for (const darken of [0, 30]) {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${base}blank`); await page.evaluate(seed, { kind, blur, darken });
    await page.goto(`${base}#/settings`); await page.locator('app-backdrop img').waitFor(); await page.waitForTimeout(700);
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); if (darken) await page.screenshot({ path: join(SHOTS, `${kind}-${blur}-settings.png`) }); }
    // the photo alone, then under a card, then under a button in a card
    await page.addStyleTag({ content: 'app-root > :not(app-backdrop) { display: none !important } .probe { position: fixed; inset: 0; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; margin: 0 !important; min-height: 100% !important }' });
    let low = Infinity, where = '';
    for (const [turned, size] of [['', { width: 360, height: 780 }], [' turned', { width: 780, height: 360 }]]) {
      await page.setViewportSize(size);
      for (const layer of ['bare', 'card', 'button in a card']) {
        await page.evaluate((layer) => {
          document.querySelector('.probe')?.remove(); if (layer === 'bare') return;
          const a = document.createElement('div'); a.className = 'probe glass'; if (layer !== 'card') { const b = document.createElement('div'); b.className = 'probe btn ghost'; a.append(b); } document.body.append(a);
        }, layer);
        await page.waitForTimeout(80);
        for (const [name, c] of Object.entries(await worst(page))) if (c < low) { low = c; where = `${name}, ${layer}${turned}`; }
      }
    }
    if (low < 4.5) bad++;
    console.log(`${kind}, blur ${blur}, darken ${darken}: lowest ${low.toFixed(2)} (${where})${low < 4.5 ? '  TOO LOW' : ''}`);
    await context.close();
  }
} finally { await browser.close(); server.close(); }
console.log(bad ? `${bad} below 4.5` : 'all text readable');
process.exit(bad ? 1 : 0);
