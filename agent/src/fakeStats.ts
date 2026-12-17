import type { Stats } from './protocol.ts';

const wave = (t: number, period: number, lo: number, hi: number) =>
  lo + ((Math.sin((t / period) * Math.PI * 2) + 1) / 2) * (hi - lo);

export function fakeStats(now = Date.now()): Stats {
  const total = 16 * 1024 ** 3;
  return {
    ts: now,
    cpu: { load: Math.round(wave(now, 9000, 5, 80)) },
    ram: { used: Math.round(wave(now, 30000, 0.3, 0.7) * total), total },
    gpu: { load: Math.round(wave(now, 13000, 2, 90)), temp: Math.round(wave(now, 20000, 40, 75)) },
  };
}
