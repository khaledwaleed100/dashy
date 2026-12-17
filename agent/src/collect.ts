import si from 'systeminformation';
import { readGpu } from './nvidia.ts';
import { readLhmCpu } from './lhm.ts';
import type { Stats } from './protocol.ts';

// Slow-changing / costly readings are cached so the 1 s tick stays light.
const cached = <T>(ttlMs: number, fn: () => Promise<T>) => {
  let at = 0, val: T | undefined;
  return async () => (Date.now() - at > ttlMs || val === undefined ? ((val = await fn()), (at = Date.now()), val) : val);
};

export function createCollector(): () => Promise<Stats> {
  const disk = cached(30_000, async () => {
    const d = (await si.fsSize()).find((x) => x.mount.startsWith('C') || x.mount === '/') ?? (await si.fsSize())[0];
    return d ? { used: d.used, total: d.size } : null;
  });
  const battery = cached(10_000, async () => {
    const b = (await si.battery())[0]; // v6 returns one entry per battery
    return b && b.percent !== null ? { percent: Math.round(b.percent), charging: b.isCharging } : null;
  });
  const procs = cached(3_000, async () => {
    const p = await si.processes();
    return p.list.sort((a, b) => b.cpu - a.cpu).slice(0, 5).map((x) => ({ name: x.name, cpu: Math.round(x.cpu * 10) / 10, mem: x.memRss * 1024 }));
  });
  const lhm = cached(2_000, readLhmCpu);

  return async () => {
    const [load, mem, nets, gpu, cpu, d, b, p] = await Promise.all([
      si.currentLoad(), si.mem(), si.networkStats(), readGpu(), lhm(), disk(), battery(), procs(),
    ]);
    return {
      ts: Date.now(),
      cpu: { load: Math.round(load.currentLoad), temp: cpu.temp, power: cpu.power },
      ram: { used: mem.active, total: mem.total },
      gpu,
      disk: d,
      net: { rx: nets.reduce((s, n) => s + (n.rx_sec ?? 0), 0), tx: nets.reduce((s, n) => s + (n.tx_sec ?? 0), 0) },
      battery: b,
      procs: p,
    };
  };
}
