import type { LhmState, Stats } from './protocol.ts';
import type { Point } from './history.ts';

const wave = (t: number, period: number, lo: number, hi: number) =>
  lo + ((Math.sin((t / period) * Math.PI * 2) + 1) / 2) * (hi - lo);

// FAKE_LHM=off|locked|no-temp, for trying the temperature set-up guide: the processor temperature goes too.
export const fakeLhm = (v: string | undefined): LhmState => (v === 'off' || v === 'locked' || v === 'no-temp' ? v : 'ok');

export function fakeStats(now = Date.now(), noCpuTemp = false): Stats {
  const total = 16 * 1024 ** 3;
  return {
    ts: now,
    cpu: { load: Math.round(wave(now, 9000, 5, 80)), temp: noCpuTemp ? null : Math.round(wave(now, 11000, 40, 80)), power: Math.round(wave(now, 7000, 8, 35)) },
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

// A made-up last 24 hours: quiet and busy spells, a 3-hour sleep, one hot spell. The same for the same `now`.
export function fakeHistory(now = Date.now(), noCpuTemp = false): Point[] {
  const end = Math.floor(now / 60_000) * 60_000, points: Point[] = [];
  let seed = 7, battery = 90;
  const noise = (n: number) => { seed = (seed * 48271) % 2147483647; return (seed % (2 * n + 1)) - n; };
  for (let ago = 1439; ago >= 0; ago--) {
    if (ago > 420 && ago <= 600) continue; // asleep from 10 to 7 hours ago
    const hot = ago >= 130 && ago < 145;
    const [load, top] = hot ? [92, 'Blender'] : ago % 240 < 30 ? [68, 'Code'] : ago % 97 < 12 ? [57, 'chrome'] : [16, 'chrome'];
    const cpu = Math.max(1, Math.min(100, load + noise(6)));
    const plugged = ago <= 300 || ago > 900;
    battery = Math.max(5, Math.min(100, battery + (plugged ? 0.4 : -0.12)));
    points.push([end - ago * 60_000, cpu, noCpuTemp ? (noise(2), null) : Math.round(38 + cpu * 0.6) + noise(2), Math.round(cpu * (hot ? 0.95 : 0.4)),
      Math.round(40 + cpu * (hot ? 0.5 : 0.25)) + noise(2), 45 + Math.round(cpu / 5) + noise(3), Math.round(battery), cpu >= 50 ? top : null]);
  }
  return points;
}
