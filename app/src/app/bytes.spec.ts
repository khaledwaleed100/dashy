import { formatBytes, fromBase64, toBase64 } from './bytes';

describe('bytes', () => {
  it('round-trips a random 256 KiB buffer without overflowing the stack', () => {
    const b = new Uint8Array(262_144);
    for (let i = 0; i < b.length; i++) b[i] = (i * 2654435761) >>> 24;
    const s = toBase64(b);
    expect(s.length).toBe(4 * Math.ceil(b.length / 3));
    expect(Array.from(fromBase64(s))).toEqual(Array.from(b));
  });

  it('round-trips Arabic text and every byte value', () => {
    const t = new TextEncoder().encode('مرحبا بالعالم – ملف.txt');
    expect(new TextDecoder().decode(fromBase64(toBase64(t)))).toBe('مرحبا بالعالم – ملف.txt');
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(Array.from(fromBase64(toBase64(all)))).toEqual(Array.from(all));
  });

  it('handles empty input and matches btoa for small input', () => {
    expect(toBase64(new Uint8Array(0))).toBe('');
    expect(fromBase64('').length).toBe(0);
    expect(toBase64(new Uint8Array([104, 105]))).toBe(btoa('hi'));
  });

  it('is fast on 256 KiB', () => {
    const b = new Uint8Array(262_144).fill(7);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) fromBase64(toBase64(b));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12.3 * 1024 * 1024)).toBe('12.3 MB');
    expect(formatBytes(1.2 * 1024 ** 3)).toBe('1.2 GB');
    expect(formatBytes(NaN)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(Infinity)).toBe('0 B');
    expect(formatBytes(1024 * 1024 - 1)).toBe('1.0 MB');
  });
});
