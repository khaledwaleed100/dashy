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

/** The lightest a pixel of the owner's photo may get (as a grey, 0 to 1): light text (#f2f6fb) reads at 4.5:1 on 113/255, less some room for JPEG. */
export const LIGHTEST = 100 / 255;

/**
 * Darkens a picture (RGBA, in place) by the owner's `darken` (0 to 100) and then rolls off its bright parts, each pixel on its own, so
 * light text can be read over any of them: a lamp or a white sky turns grey while the dark around it stays as it is.
 */
export function shadeForText(px: Uint8ClampedArray, darken: number): void {
  const linear = Float32Array.from({ length: 256 }, (_, v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  const keep = 1 - darken / 100, N = 4096;
  const scale = Float32Array.from({ length: N + 1 }, (_, i) => { // by luminance: how much of the colour is kept
    const l = i / N, grey = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
    return grey > 0 ? (LIGHTEST * (1 - (1 - grey * keep) ** (1 / LIGHTEST))) / grey : keep;
  });
  for (let i = 0; i + 3 < px.length; i += 4) {
    const k = scale[Math.round((0.2126 * linear[px[i]] + 0.7152 * linear[px[i + 1]] + 0.0722 * linear[px[i + 2]]) * N)];
    px[i] *= k; px[i + 1] *= k; px[i + 2] *= k;
  }
}
