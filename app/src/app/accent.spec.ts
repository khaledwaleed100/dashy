import { contrast, pickAccents } from './accent';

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
