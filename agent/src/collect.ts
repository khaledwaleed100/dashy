import { cpus } from 'node:os';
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
  cpus: typeof cpus;
};

// Busy and total time of all cores since boot.
function cpuTimes(list: ReturnType<typeof cpus>) {
  let idle = 0, total = 0;
  for (const { times: t } of list) {
    idle += t.idle;
    // Windows counts interrupt time inside sys too (systeminformation corrects for the same)
    total += t.user + t.nice + t.sys + t.idle + (process.platform === 'win32' ? 0 : t.irq);
  }
  return { cores: list.length, idle, total };
}

export function createCollector(deps: Partial<CollectorDeps> = {}) {
  const d: CollectorDeps = { si, readGpu, readLhm: readLhmCpu, now: Date.now, cpus, ...deps };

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
    // pid 0 is Windows' "System Idle Process": the unused CPU, not a program
    return p.list.filter((x) => x.pid !== 0).sort((a, b) => b.cpu - a.cpu);
  });
  const lhm = cached(d.readLhm);
  const gpu = () => d.readGpu().catch(() => null);
  const percent = (n: number) => Math.round(n);

  // light() has its own snapshot: si.currentLoad() measures since whoever called it last, so full()
  // at 1 Hz would leave a 15 s sample covering under a second.
  let before = cpuTimes(d.cpus()), lastLoad = 0;
  const ownLoad = () => {
    const after = cpuTimes(d.cpus());
    const total = after.total - before.total;
    if (after.cores === before.cores && total > 0) lastLoad = percent(Math.min(100, Math.max(0, (1 - (after.idle - before.idle) / total) * 100)));
    before = after;
    return lastLoad;
  };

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
      const load = ownLoad();
      const [mem, g, cpu, b] = await Promise.all([
        d.si.mem(), o.gpu ? gpu() : null, lhm(2_000), battery(60_000),
      ]);
      return {
        t: d.now(),
        cpu: load,
        cpuTemp: cpu?.temp ?? null,
        gpu: g?.load ?? null,
        gpuTemp: g?.temp ?? null,
        ram: percent((mem.active / mem.total) * 100),
        battery: b && { percent: b.percent, plugged: b.plugged },
      };
    },

    async topProgram(): Promise<string | null> {
      // A program is often many processes (Chrome). Each cpu is a share of the whole machine on
      // Windows and Linux, so they add up. The name is spelled as its busiest process has it.
      const programs = new Map<string, { name: string; cpu: number }>();
      for (const x of (await procs(3_000)) ?? []) {
        const name = x.name.replace(/\.exe$/i, '');
        const key = name.toLowerCase();
        const sum = programs.get(key) ?? { name, cpu: 0 };
        sum.cpu += x.cpu;
        programs.set(key, sum);
      }
      return [...programs.values()].sort((a, b) => b.cpu - a.cpu)[0]?.name ?? null;
    },
  };
}
