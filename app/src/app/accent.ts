// Accent colours taken from a photo, readable on dark glass. Algorithm in the Phase 1 plan, Task 9.

type Rgb = [number, number, number];
const GLASS = '#141414';

function parse(hex: string): Rgb {
  const v = parseInt(hex.slice(1, 7), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function hex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');
}

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two `#rrggbb` colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function toRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Lighten in HSL steps of 0.05 (at most 6) until it reads on dark glass; null if it never does. */
function readable(c: Rgb): string | null {
  const [h, s, l] = toHsl(c);
  for (let i = 0; i <= 6; i++) {
    const out = hex(i === 0 ? c : toRgb(h, s, Math.min(1, l + 0.05 * i)));
    if (contrast(out, GLASS) >= 4.5) return out;
  }
  return null;
}

type Bin = { n: number; sat: number; r: number; g: number; b: number };

/** The photo's two main colours (RGBA pixels), at least 60° of hue apart; null for a grey or one-colour photo. */
export function pickAccents(px: Uint8ClampedArray): { mint: string; sky: string } | null {
  const bins: Bin[] = Array.from({ length: 12 }, () => ({ n: 0, sat: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i + 3 < px.length; i += 4) {
    const rgb: Rgb = [px[i], px[i + 1], px[i + 2]];
    const [h, s, l] = toHsl(rgb);
    if (s < 0.35 || l < 0.2 || l > 0.85) continue;
    const bin = bins[Math.floor(h / 30) % 12];
    bin.n++; bin.sat += s; bin.r += rgb[0]; bin.g += rgb[1]; bin.b += rgb[2];
  }
  const weight = (b: Bin) => b.sat; // count × average saturation = the sum of saturations
  const used = bins.map((b, i) => ({ b, i })).filter(({ b }) => b.n > 0);
  if (used.length < 2) return null;
  const first = used.reduce((a, c) => (weight(c.b) > weight(a.b) ? c : a));
  const far = used.filter(({ i }) => { const d = Math.abs(i - first.i); return Math.min(d, 12 - d) >= 2; }); // ≥ 60°
  if (!far.length) return null;
  const second = far.reduce((a, c) => (weight(c.b) > weight(a.b) ? c : a));
  const avg = (b: Bin): Rgb => [b.r / b.n, b.g / b.n, b.b / b.n];
  const mint = readable(avg(first.b)), sky = readable(avg(second.b));
  return mint && sky ? { mint, sky } : null;
}

const LIGHTEST = 104 / 255; // light grey text (#e4ecf5) reads at 4.5:1 on this grey and anything darker

/** How much black (0 to 1) a photo needs over it before the app's light text can be read on its bright parts. */
export function dimFor(px: Uint8ClampedArray): number {
  const greys: number[] = [];
  for (let i = 0; i + 3 < px.length; i += 4) {
    const l = luminance([px[i], px[i + 1], px[i + 2]]);
    greys.push(l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
  }
  if (!greys.length) return 0;
  greys.sort((a, b) => a - b);
  const bright = greys[Math.floor((greys.length - 1) * 0.98)]; // a lamp or a glint doesn't count
  return bright <= LIGHTEST ? 0 : Math.ceil((1 - LIGHTEST / bright) * 100) / 100;
}
