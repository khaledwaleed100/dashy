// Draws Dashy's icon ("Two panes": the orange laptop screen seen through a glass phone) into every file that needs it:
// the phone's launcher icons and opening screen, the browser icon, Dashy.exe's icon and docs/icon.png.
// Run: node scripts/make-icons.mjs   (needs Playwright with Chromium). The app's own copy of the drawing is app/src/app/icon.ts.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), res = join(root, 'app/android/app/src/main/res');

const W = 65, H = 61.2;
const MARK = `<defs><clipPath id="p"><rect x="29.7" y="12" width="35.2" height="49.2" rx="9.5"/></clipPath>
<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter>
<linearGradient id="e" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity=".35"/></linearGradient></defs>
<rect width="53" height="39" rx="9.5" fill="#d9531e"/>
<g clip-path="url(#p)"><rect x="29.7" y="12" width="35.2" height="49.2" fill="#363b48"/><rect width="53" height="39" rx="9.5" fill="#f0712f" filter="url(#b)"/><rect x="29.7" y="12" width="35.2" height="49.2" fill="#fff" fill-opacity=".26"/></g>
<rect x="30.4" y="12.7" width="33.8" height="47.8" rx="8.8" fill="none" stroke="url(#e)" stroke-width="1.5"/>
<rect x="42.3" y="54" width="10" height="2.7" rx="1.35" fill="#fff"/>`;
const TILE = '<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#121826"/><stop offset="1" stop-color="#05080e"/></linearGradient></defs>';
// share: how much of the width the drawing takes; tile: null, 'square' (rounded) or 'round' or 'full'
function svg(w, h, share, tile) {
  const m = Math.min(w, h), k = (m * share) / W, x = (w - W * k) / 2, y = (h - H * k) / 2;
  const back = !tile ? '' : tile === 'full' ? `<rect width="${w}" height="${h}" fill="#0b0f18"/>` : `${TILE}<rect width="${w}" height="${h}" rx="${tile === 'round' ? m / 2 : m * 0.23}" fill="url(#t)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${back}<g transform="translate(${x} ${y}) scale(${k})">${MARK}</g></svg>`;
}
const browser = await chromium.launch(), page = await browser.newPage();
const draw = async (w, h, share, tile, pixels = false) => {
  const out = await page.evaluate(async ([src, w, h, pixels]) => {
    const img = new Image(); img.src = 'data:image/svg+xml,' + encodeURIComponent(src); await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
    return { png: c.toDataURL('image/png').split(',')[1], raw: pixels ? Array.from(g.getImageData(0, 0, w, h).data) : [] };
  }, [svg(w, h, share, tile), w, h, pixels]);
  return { png: Buffer.from(out.png, 'base64'), raw: Buffer.from(out.raw) };
};
const save = async (file, ...a) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, (await draw(...a)).png); };

// Small sizes as plain bitmaps, which every part of Windows reads; 256 as PNG.
async function ico(file, sizes) {
  const parts = [];
  for (const n of sizes) {
    const { png, raw } = await draw(n, n, n <= 32 ? 0.8 : n <= 48 ? 0.72 : 0.6, 'square', n < 256);
    if (n >= 256) { parts.push([n, png]); continue; }
    const head = Buffer.alloc(40), px = Buffer.alloc(n * n * 4), mask = Buffer.alloc(Math.ceil(n / 32) * 4 * n);
    head.writeUInt32LE(40, 0); head.writeInt32LE(n, 4); head.writeInt32LE(n * 2, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14); head.writeUInt32LE(px.length + mask.length, 20);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const s = (y * n + x) * 4, d = ((n - 1 - y) * n + x) * 4;
      px[d] = raw[s + 2]; px[d + 1] = raw[s + 1]; px[d + 2] = raw[s]; px[d + 3] = raw[s + 3];
      if (raw[s + 3] === 0) mask[(n - 1 - y) * Math.ceil(n / 32) * 4 + (x >> 3)] |= 0x80 >> (x & 7);
    }
    parts.push([n, Buffer.concat([head, px, mask])]);
  }
  const dir = Buffer.alloc(6 + 16 * parts.length); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(parts.length, 4);
  let at = dir.length;
  parts.forEach(([n, b], i) => {
    const o = 6 + i * 16;
    dir[o] = dir[o + 1] = n >= 256 ? 0 : n; dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6); dir.writeUInt32LE(b.length, o + 8); dir.writeUInt32LE(at, o + 12);
    at += b.length;
  });
  writeFileSync(file, Buffer.concat([dir, ...parts.map((p) => p[1])]));
}

const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITY)) {
  await save(join(res, `mipmap-${d}/ic_launcher.png`), 48 * k, 48 * k, 0.6, 'square');
  await save(join(res, `mipmap-${d}/ic_launcher_round.png`), 48 * k, 48 * k, 0.56, 'round');
  await save(join(res, `mipmap-${d}/ic_launcher_foreground.png`), 108 * k, 108 * k, 0.4, null); // Android shows the middle 72 of 108
}
const SPLASH = { '': [480, 320], '-land-mdpi': [480, 320], '-land-hdpi': [800, 480], '-land-xhdpi': [1280, 720], '-land-xxhdpi': [1600, 960], '-land-xxxhdpi': [1920, 1280], '-port-mdpi': [320, 480], '-port-hdpi': [480, 800], '-port-xhdpi': [720, 1280], '-port-xxhdpi': [960, 1600], '-port-xxxhdpi': [1280, 1920] };
for (const [d, [w, h]] of Object.entries(SPLASH)) await save(join(res, `drawable${d}/splash.png`), w, h, 0.26, 'full');
await save(join(root, 'docs/icon.png'), 512, 512, 0.6, 'square');
await ico(join(root, 'app/public/favicon.ico'), [16, 32, 48]);
await ico(join(root, 'agent/windows/Dashy.ico'), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
await browser.close();
