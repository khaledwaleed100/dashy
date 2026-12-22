import { contrast, pickAccents, shadeForText } from './accent';

function pixels(...colours: [string, number][]): Uint8ClampedArray {
  const out: number[] = [];
  for (const [hex, n] of colours) {
    const v = parseInt(hex.slice(1), 16);
    for (let i = 0; i < n; i++) out.push((v >> 16) & 255, (v >> 8) & 255, v & 255, 255);
  }
  return new Uint8ClampedArray(out);
}

function hue(hex: string): number {
  const v = parseInt(hex.slice(1), 16);
  const r = ((v >> 16) & 255) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe('accent', () => {
  it('finds the two main colours of a sunset photo', () => {
    const a = pickAccents(pixels(['#ff8a3d', 600], ['#3d6bff', 400]));
    expect(a).not.toBeNull();
    expect(Math.abs(hue(a!.mint) - hue('#ff8a3d'))).toBeLessThan(15); // orange
    expect(Math.abs(hue(a!.sky) - hue('#3d6bff'))).toBeLessThan(15);  // blue
  });

  it('makes accents readable on dark glass', () => {
    for (const px of [pixels(['#ff8a3d', 500], ['#3d6bff', 500]), pixels(['#7a1f2b', 500], ['#1f3a7a', 500])]) {
      const a = pickAccents(px);
      expect(a).not.toBeNull();
      for (const c of [a!.mint, a!.sky]) expect(contrast(c, '#141414')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives up on a grey photo', () => {
    expect(pickAccents(pixels(['#808080', 1000]))).toBeNull();
  });

  it('gives up when the photo has only one colour family', () => {
    expect(pickAccents(pixels(['#ff8a3d', 500], ['#ff9a4d', 500]))).toBeNull();
  });

  it('computes WCAG contrast', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#777777', '#777777')).toBe(1);
  });
});

describe('shadeForText', () => {
  const hex = (p: Uint8ClampedArray, i = 0) => '#' + [0, 1, 2].map((k) => p[i + k].toString(16).padStart(2, '0')).join('');
  const shade = (c: string, darken = 0) => { const p = pixels([c, 1]); shadeForText(p, darken); return hex(p); };

  it('light grey text can be read on every colour', () => {
    const steps = [0, 51, 102, 153, 204, 255], all: number[] = [];
    for (const r of steps) for (const g of steps) for (const b of steps) all.push(r, g, b, 255);
    for (const darken of [0, 30, 60]) {
      const p = new Uint8ClampedArray(all);
      shadeForText(p, darken);
      for (let i = 0; i < p.length; i += 4) expect(contrast('#f2f6fb', hex(p, i))).toBeGreaterThanOrEqual(4.6);
    }
  });

  it('each pixel on its own: a small bright spot is shaded and the dark around it is left alone', () => {
    const p = pixels(['#0c1020', 9999], ['#ffffff', 1]);
    shadeForText(p, 0);
    expect(contrast('#f2f6fb', hex(p, 9999 * 4))).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(p[2] - 0x20)).toBeLessThanOrEqual(3);
  });

  it('brighter stays brighter, colours keep their hue, and Darken darkens', () => {
    const greys = [0, 40, 80, 120, 160, 200, 255].map((v) => parseInt(shade('#' + v.toString(16).padStart(2, '0').repeat(3)).slice(1, 3), 16));
    expect([...greys].sort((a, b) => a - b)).toEqual(greys);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(shade('#ff8040').slice(i, i + 2), 16));
    expect(r / g).toBeCloseTo(255 / 128, 1); expect(g / b).toBeCloseTo(2, 1);
    expect(parseInt(shade('#808080', 60).slice(1, 3), 16)).toBeLessThan(parseInt(shade('#808080', 0).slice(1, 3), 16));
  });
});
