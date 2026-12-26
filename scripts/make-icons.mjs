// Draws Rabtix's icon ("Two clear screens": the laptop, seen through the phone, with an orange R) into every file that needs it:
// the phone's launcher icons and opening screen, the browser icon, Rabtix.exe's icon and docs/icon.png.
// Run: node scripts/make-icons.mjs   (needs Playwright with Chromium). The app's own copy of the drawing is app/src/app/icon.ts.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), res = join(root, 'app/android/app/src/main/res');

const W = 48.7, H = 49.5;
const MARK = `<path d="M5.1 9.7h32.1a4 4 0 0 1 4 4v18.9a4 4 0 0 1-4 4H5.1a4 4 0 0 1-4-4V13.7a4 4 0 0 1 4-4z" fill="#272a35" stroke="#b1b8ca" stroke-width="2.1"/>
<rect y="39.3" width="24" height="3" rx="1.5" fill="#b1b8ca"/>
<rect x="20.3" y="1" width="27.4" height="47.5" rx="6.5" fill="#3b404f"/>
<path d="M21 9.7h16.2a4 4 0 0 1 4 4v18.9a4 4 0 0 1-4 4H21" fill="none" stroke="#7f8390" stroke-width="2.1"/>
<path d="M23.2 13.6q0-1 1-1h7.3c4.4 0 6.7 2.4 6.7 6.2q0 4.2-3.6 5.9l3.9 9h-5.6l-3.2-8.1h-1.4v8.1h-5.1zM28.3 16.7v4.6h2.2q2.4 0 2.4-2.3t-2.4-2.3z" fill-rule="evenodd" fill="#f0712f"/>
<rect x="20.3" y="1" width="27.4" height="47.5" rx="6.5" fill="none" stroke="#eef5ff" stroke-width="2"/>
<rect x="30.3" y="4.5" width="7.3" height="1.8" rx=".9" fill="#eef5ff"/><rect x="29.4" y="43.4" width="9.2" height="1.8" rx=".9" fill="#eef5ff"/>`;
// For 32 pixels and less: thicker lines, nothing that would turn to dust.
const SMALL = `<rect x="1.75" y="9.2" width="38" height="26" rx="4.5" fill="#272a35" stroke="#b1b8ca" stroke-width="3.5"/><rect y="39" width="24" height="4.2" rx="2.1" fill="#b1b8ca"/>
<rect x="20.3" y="1.75" width="26.65" height="46" rx="6.5" fill="#3b404f" stroke="#eef5ff" stroke-width="3.5"/>
<path d="M24.6 13h6.9c4.2 0 6.8 2.4 6.8 6.3q0 4-3.7 5.8l4 8.9h-6.2l-3.2-7.8h-.2V34h-4.4zM29 17.2v4.8h2.1q2.3 0 2.3-2.4t-2.3-2.4z" fill-rule="evenodd" fill="#ff7a35"/>`;
const TILE = '<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#121826"/><stop offset="1" stop-color="#05080e"/></linearGradient></defs>';
// share: how much of the width the drawing takes; tile: null, 'square' (rounded) or 'round' or 'full'
function svg(w, h, share, tile) {
  const m = Math.min(w, h), k = (m * share) / H, x = (w - W * k) / 2, y = (h - H * k) / 2;
  const back = !tile ? '' : tile === 'full' ? `<rect width="${w}" height="${h}" fill="#0b0f18"/>` : `${TILE}<rect width="${w}" height="${h}" rx="${tile === 'round' ? m / 2 : m * 0.23}" fill="url(#t)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${back}<g transform="translate(${x} ${y}) scale(${k})">${m <= 32 ? SMALL : MARK}</g></svg>`;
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
    const { png, raw } = await draw(n, n, n <= 32 ? 0.82 : n <= 48 ? 0.72 : 0.6, 'square', n < 256);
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
await ico(join(root, 'agent/windows/Rabtix.ico'), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
await ico(join(root, 'agent/src/tray.ico'), [16, 20, 24, 28, 32, 40, 48]); // beside the clock
await browser.close();
