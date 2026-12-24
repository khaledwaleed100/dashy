import { statfs } from 'node:fs/promises';
import { cpus, freemem, totalmem } from 'node:os';
import type si from 'systeminformation';
import { readGpu } from './nvidia.ts';
import { readLhmCpu } from './lhm.ts';
import type { NetRate } from './net.ts';
import type { LhmState, Stats } from './protocol.ts';
import { siBattery as askBattery, siLoad, siProcesses } from './si.ts';

// One small sample for history and alerts. cpu, gpu and ram are percentages.
export type Reading = {
  t: number; cpu: number; cpuTemp: number | null; gpu: number | null; gpuTemp: number | null; ram: number;
  battery: { percent: number; plugged: boolean | null } | null; // plugged null: can't be told
};

export type CollectorDeps = {
  si: Pick<typeof si, 'currentLoad' | 'battery' | 'processes'>;
  disk: () => Promise<{ used: number; total: number }>;
  net: () => Promise<NetRate>;
  readGpu: typeof readGpu;
  readLhm: () => Promise<{ temp: number | null; power: number | null; state?: LhmState }>;
  now: () => number;
  cpus: typeof cpus;
  totalmem: typeof totalmem;
  freemem: typeof freemem;
  wait: (ms: number) => Promise<unknown>;
  limit: (fn: () => void, ms: number) => () => void; // calls fn after ms; returns how to cancel
  // Windows' own power status, when something supplies it: null until it has. percent null = no battery.
  power?: () => { percent: number | null; plugged: boolean } | null;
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

// The drive Windows is on, without starting anything.
const systemDisk = async () => {
  const s = await statfs(process.platform === 'win32' ? 'C:\\' : '/');
  return { used: (s.blocks - s.bfree) * s.bsize, total: s.blocks * s.bsize };
};

const HUNG = 30_000; // a read this old is not coming back
const STALE = 10_000, BASELINE = 2_000; // process list

export function createCollector(deps: Partial<CollectorDeps> = {}) {
  const d: CollectorDeps = { si: { currentLoad: siLoad, battery: askBattery, processes: siProcesses },
    disk: systemDisk, net: async () => ({ rx: 0, tx: 0 }), readGpu, readLhm: readLhmCpu, now: Date.now, cpus, totalmem, freemem,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    limit: (fn, ms) => { const h = setTimeout(fn, ms).unref(); return () => clearTimeout(h); }, ...deps };

  // Slow-changing / costly readings are cached so the 1 s tick stays light. A read in progress is
  // shared, and its age counts from when it arrives, so a slow one is not due again at once. A failed
  // one is null. One that has not come back after HUNG is given up: whoever waits on it gets null.
  const cached = <T>(fn: () => Promise<T>) => {
    let at = -Infinity, started = 0, done = false, last: T | null = null;
    let reading: Promise<T | null> | null = null;
    const read = () => {
      if (reading && d.now() - started < HUNG) return reading;
      started = d.now();
      let mine: Promise<T | null> | null = null;
      mine = new Promise<T | null>((resolve) => {
        const cancel = d.limit(() => {
          if (reading === mine) { reading = null; done = true; last = null; }
          resolve(null);
        }, HUNG);
        void fn().catch(() => null).then((v) => {
          cancel();
          if (reading === mine) { at = d.now(); done = true; reading = null; last = v; }
          resolve(v);
        });
      });
      return (reading = mine);
    };
    // Each caller says how old a value it accepts, and whether it would rather have the old one than wait.
    const get = (maxAge: number, noWait = false): Promise<T | null> => {
      const age = d.now() - at;
      if (!reading && age >= 0 && age < maxAge) return Promise.resolve(last);
      const next = read();
      return noWait && done ? Promise.resolve(last) : next;
    };
    return Object.assign(get, { read, age: () => d.now() - at });
  };
  const disk = cached(d.disk), net = cached(d.net);
  // systeminformation's battery is a poor witness, so it is only the fallback. A level it can't parse
  // becomes 0. On Windows acConnected is "isCharging || status 2": a low or critical battery counts as
  // charging, so reads as connected, and a full one on the charger reads as not connected. So does one
  // held below full to spare it, often at 80 %: from 60 % up, "not connected" says nothing.
  const siBattery = cached(async () => {
    const b = (await d.si.battery())[0]; // v6 returns one entry per battery
    const level: unknown = b?.percent;
    if (!b || typeof level !== 'number' || !Number.isFinite(level) || (level === 0 && !((b.currentCapacity ?? 0) > 0))) return null;
    const percent = Math.round(level);
    const plugged = b.acConnected ? (percent > 50 ? true : null) : percent < 60 ? false : null;
    return { percent, charging: b.isCharging, plugged };
  });
  type Battery = { percent: number; charging: boolean; plugged: boolean | null };
  const battery = async (maxAge: number): Promise<Battery | null> => {
    let p: ReturnType<NonNullable<CollectorDeps['power']>> = null;
    try { p = d.power?.() ?? null; } catch { /* fall back */ }
    if (!p) return siBattery(maxAge);
    if (p.percent === null) return null;
    const percent = Math.round(p.percent);
    return { percent, charging: p.plugged && percent < 100, plugged: p.plugged };
  };

  // si's per-process CPU is the time used since the previous call, however long ago that was.
  let readAt = -Infinity, covers = Infinity; // covers: how much time the latest list spans
  const procs = cached(async () => {
    const p = await d.si.processes();
    covers = d.now() - readAt;
    readAt = d.now();
    // pid 0 is Windows' "System Idle Process": the unused CPU, not a program
    return p.list.filter((x) => x.pid !== 0).sort((a, b) => b.cpu - a.cpu);
  });
  // A list that says what is busy now: if need be, take a baseline and read again shortly after.
  const recentProcs = async () => {
    const age = procs.age();
    if (age >= 0 && age <= STALE) {
      const list = await procs(3_000);
      if (covers <= STALE) return list;
    } else if ((await procs.read()) === null) return null;
    await d.wait(BASELINE);
    return procs.read();
  };
  let busiest: Promise<string | null> | null = null;
  const findBusiest = async () => {
    // A program is often many processes (Chrome). Each cpu is a share of the whole machine on
    // Windows and Linux, so they add up. The name is spelled as its busiest process has it.
    const programs = new Map<string, { name: string; cpu: number }>();
    for (const x of (await recentProcs()) ?? []) {
      const name = x.name.replace(/\.exe$/i, '');
      const key = name.toLowerCase();
      const sum = programs.get(key) ?? { name, cpu: 0 };
      sum.cpu += x.cpu;
      programs.set(key, sum);
    }
    return [...programs.values()].sort((a, b) => b.cpu - a.cpu)[0]?.name ?? null;
  };
  const lhm = cached(d.readLhm);
  const gpu = () => d.readGpu().catch(() => null);
  const percent = (n: number) => Math.round(n);
  const memory = () => { const total = d.totalmem(); return { used: total - d.freemem(), total }; };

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
      const [load, speed, g, cpu, dk, b, p] = await Promise.all([
        d.si.currentLoad(), net(900, true), gpu(), lhm(2_000), disk(30_000), battery(10_000), procs(3_000, true),
      ]);
      return {
        ts: d.now(),
        cpu: { load: percent(load.currentLoad), temp: cpu?.temp ?? null, power: cpu?.power ?? null },
        ram: memory(),
        gpu: g,
        disk: dk,
        net: speed ?? { rx: 0, tx: 0 },
        battery: b && { percent: b.percent, charging: b.charging, ...(b.plugged === null ? {} : { plugged: b.plugged }) },
        procs: (p ?? []).slice(0, 5).map((x) => ({ name: x.name, cpu: Math.round(x.cpu * 10) / 10, mem: x.memRss * 1024 })),
      };
    },

    // Cheap enough to run all day with no phone connected: no process list, and the graphics card
    // only when asked (reading an NVIDIA card wakes it).
    async light(o: { gpu: boolean }): Promise<Reading> {
      const load = ownLoad();
      const ram = memory();
      const [g, cpu, b] = await Promise.all([
        o.gpu ? gpu() : null, lhm(2_000), battery(60_000),
      ]);
      return {
        t: d.now(),
        cpu: load,
        cpuTemp: cpu?.temp ?? null,
        gpu: g?.load ?? null,
        gpuTemp: g?.temp ?? null,
        ram: percent((ram.used / ram.total) * 100),
        battery: b && { percent: b.percent, plugged: b.plugged },
      };
    },

    // Read now, not from the cache: the owner is setting it up. Callers at the same moment share the read.
    async sensors(): Promise<{ lhm: LhmState }> {
      const r = await lhm.read();
      return { lhm: r?.state ?? (typeof r?.temp === 'number' ? 'ok' : 'off') };
    },

    topProgram(): Promise<string | null> {
      return (busiest ??= findBusiest().finally(() => { busiest = null; }));
    },
  };
}
