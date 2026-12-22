import si from 'systeminformation';
import { readGpu } from './nvidia.ts';
import { readLhmCpu } from './lhm.ts';
import type { Stats } from './protocol.ts';

// One small sample for history and alerts. cpu, gpu and ram are percentages.
export type Reading = {
  t: number; cpu: number; cpuTemp: number | null; gpu: number | null; gpuTemp: number | null; ram: number;
  battery: { percent: number; plugged: boolean } | null;
};

export type CollectorDeps = {
  si: Pick<typeof si, 'currentLoad' | 'mem' | 'networkStats' | 'fsSize' | 'battery' | 'processes'>;
  readGpu: typeof readGpu;
  readLhm: () => Promise<{ temp: number | null; power: number | null }>;
  now: () => number;
};

export function createCollector(deps: Partial<CollectorDeps> = {}) {
  const d: CollectorDeps = { si, readGpu, readLhm: readLhmCpu, now: Date.now, ...deps };

  // Slow-changing / costly readings are cached so the 1 s tick stays light. A failed one is null, and
  // is not retried before it is due again. Each caller says how old a value it accepts.
  const cached = <T>(fn: () => Promise<T>) => {
    let at = -Infinity, val: Promise<T | null>;
    return (maxAge: number) => {
      const age = d.now() - at;
      if (age >= maxAge || age < 0) { at = d.now(); val = fn().catch(() => null); }
      return val;
    };
  };
  const disk = cached(async () => {
    const all = await d.si.fsSize();
    const c = all.find((x) => x.mount.startsWith('C') || x.mount === '/') ?? all[0];
    return c ? { used: c.used, total: c.size } : null;
  });
  const battery = cached(async () => {
    const b = (await d.si.battery())[0]; // v6 returns one entry per battery
    return b && b.percent !== null ? { percent: Math.round(b.percent), charging: b.isCharging, plugged: b.acConnected } : null;
  });
  const procs = cached(async () => {
    const p = await d.si.processes();
    return [...p.list].sort((a, b) => b.cpu - a.cpu);
  });
  const lhm = cached(d.readLhm);
  const gpu = () => d.readGpu().catch(() => null);
  const percent = (n: number) => Math.round(n);

  return {
    async full(): Promise<Stats> {
      const [load, mem, nets, g, cpu, dk, b, p] = await Promise.all([
        d.si.currentLoad(), d.si.mem(), d.si.networkStats(), gpu(), lhm(2_000), disk(30_000), battery(10_000), procs(3_000),
      ]);
      return {
        ts: d.now(),
        cpu: { load: percent(load.currentLoad), temp: cpu?.temp ?? null, power: cpu?.power ?? null },
        ram: { used: mem.active, total: mem.total },
        gpu: g,
        disk: dk,
        net: { rx: nets.reduce((s, n) => s + (n.rx_sec ?? 0), 0), tx: nets.reduce((s, n) => s + (n.tx_sec ?? 0), 0) },
        battery: b,
        procs: (p ?? []).slice(0, 5).map((x) => ({ name: x.name, cpu: Math.round(x.cpu * 10) / 10, mem: x.memRss * 1024 })),
      };
    },

    // Cheap enough to run all day with no phone connected: no process list, and the graphics card
    // only when asked (reading an NVIDIA card wakes it).
    async light(o: { gpu: boolean }): Promise<Reading> {
      const [load, mem, g, cpu, b] = await Promise.all([
        d.si.currentLoad(), d.si.mem(), o.gpu ? gpu() : null, lhm(2_000), battery(60_000),
      ]);
      return {
        t: d.now(),
        cpu: percent(load.currentLoad),
        cpuTemp: cpu?.temp ?? null,
        gpu: g?.load ?? null,
        gpuTemp: g?.temp ?? null,
        ram: percent((mem.active / mem.total) * 100),
        battery: b && { percent: b.percent, plugged: b.plugged },
      };
    },

    async topProgram(): Promise<string | null> {
      const top = (await procs(3_000))?.find((x) => x.pid !== 0); // pid 0 is Windows' "System Idle Process"
      return top ? top.name.replace(/\.exe$/i, '') : null;
    },
  };
}
