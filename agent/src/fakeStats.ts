import type { Stats } from './protocol.ts';

const wave = (t: number, period: number, lo: number, hi: number) =>
  lo + ((Math.sin((t / period) * Math.PI * 2) + 1) / 2) * (hi - lo);

export function fakeStats(now = Date.now()): Stats {
  const total = 16 * 1024 ** 3;
  return {
    ts: now,
    cpu: { load: Math.round(wave(now, 9000, 5, 80)), temp: Math.round(wave(now, 11000, 40, 80)), power: Math.round(wave(now, 7000, 8, 35)) },
    ram: { used: Math.round(wave(now, 30000, 0.3, 0.7) * total), total },
    gpu: { name: 'NVIDIA GeForce RTX (fake)', load: Math.round(wave(now, 13000, 2, 90)), temp: Math.round(wave(now, 20000, 40, 75)),
      vramUsed: Math.round(wave(now, 25000, 0.5, 4) * 1024 ** 3), vramTotal: 6 * 1024 ** 3, fan: Math.round(wave(now, 17000, 0, 60)), power: Math.round(wave(now, 8000, 10, 80)) },
    disk: { used: 310 * 1024 ** 3, total: 512 * 1024 ** 3 },
    net: { rx: Math.round(wave(now, 5000, 0, 5e6)), tx: Math.round(wave(now, 6000, 0, 8e5)) },
    battery: { percent: 72, charging: true },
    procs: [
      { name: 'chrome.exe', cpu: 12, mem: 1.2 * 1024 ** 3 },
      { name: 'Code.exe', cpu: 6, mem: 0.8 * 1024 ** 3 },
      { name: 'node.exe', cpu: 2, mem: 0.1 * 1024 ** 3 },
    ],
  };
}
