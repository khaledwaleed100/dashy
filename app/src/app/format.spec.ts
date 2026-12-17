import { describe, it, expect } from 'vitest';
import { bytes, rate, pct } from './format';

describe('format', () => {
  it('bytes', () => {
    expect(bytes(0)).toBe('0 B');
    expect(bytes(1536)).toBe('1.5 KB');
    expect(bytes(8.3 * 1024 ** 3)).toBe('8.3 GB');
  });
  it('rate adds /s', () => expect(rate(2 * 1024 ** 2)).toBe('2.0 MB/s'));
  it('pct clamps and guards zero/NaN totals', () => {
    expect(pct(5, 10)).toBe(50);
    expect(pct(20, 10)).toBe(100);
    expect(pct(1, 0)).toBe(0);
  });
});
