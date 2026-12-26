// What is running on the laptop, grouped by program, and the rules for bringing one to the front or ending it.
// Any program can be ended; the only exception is Rabtix itself (the agent and its descendants), found by pid, never by name.
export type ProcInfo = { pid: number; ppid: number; name: string; cpu: number; memBytes: number };
export type TaskGroup = { name: string; count: number; cpu: number; mem: number; canEnd: boolean };
export type KillResult = 'ended' | 'refused' | 'gone';
export type TaskSource = { list(): Promise<ProcInfo[]>; focus(pids: number[]): Promise<boolean>; kill(pid: number): Promise<KillResult> };
export type TasksHub = { list(): Promise<TaskGroup[]>; focus(name: string): Promise<void>; end(name: string): Promise<{ ended: number; refused: number }> };

const MAX_GROUPS = 200;
const stripExe = (n: string) => n.replace(/\.exe$/i, '');
const keyOf = (n: string) => stripExe(n).toLowerCase();

// The agent's pid, its parent when that is the command shell the .bat started, and every process whose parent chain reaches them
// (that covers the shell's console host, so ending "Console Window Host" can't take Rabtix down). Any other parent stays endable.
const SHELLS = new Set(['cmd', 'powershell', 'pwsh']);
export function dashyPids(procs: { pid: number; ppid: number; name: string }[], selfPid: number): Set<number> {
  const self = new Set([selfPid]);
  const me = procs.find((x) => x.pid === selfPid);
  const parent = me && me.ppid > 0 ? procs.find((x) => x.pid === me.ppid) : undefined;
  if (parent && SHELLS.has(keyOf(parent.name))) self.add(parent.pid);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of procs) if (!self.has(x.pid) && self.has(x.ppid)) { self.add(x.pid); grew = true; }
  }
  return self;
}

export function createTasks(o: { source: TaskSource; selfPid?: number; now?: () => number; ttlMs?: number }): TasksHub {
  const { source, selfPid = process.pid, now = Date.now, ttlMs = 1500 } = o;
  let cache: { at: number; groups: TaskGroup[] } | null = null;

  let gen = 0; // bumped by every end: a list that began before it must not refill the cache

  const real = (procs: ProcInfo[]) => procs.filter((x) => x.pid !== 0); // pid 0 is System Idle Process

  const members = (procs: ProcInfo[], name: string) => {
    const k = keyOf(name);
    return real(procs).filter((x) => keyOf(x.name) === k);
  };

  const build = (procs: ProcInfo[]): TaskGroup[] => {
    const self = dashyPids(procs, selfPid);
    const by = new Map<string, TaskGroup>();
    for (const x of real(procs)) {
      const k = keyOf(x.name);
      const g = by.get(k) ?? { name: stripExe(x.name), count: 0, cpu: 0, mem: 0, canEnd: false };
      g.count++; g.cpu += x.cpu; g.mem += x.memBytes;
      if (!self.has(x.pid)) g.canEnd = true;
      by.set(k, g);
    }
    return [...by.values()]
      .map((g) => ({ ...g, cpu: Math.round(g.cpu * 10) / 10 }))
      .sort((a, b) => b.cpu - a.cpu || b.mem - a.mem)
      .slice(0, MAX_GROUPS);
  };

  const closed = () => new Error('That program has already closed.');

  return {
    async list() {
      const t = now();
      if (cache && t - cache.at < ttlMs) return cache.groups;
      const g = gen;
      const groups = build(await source.list());
      if (g === gen) cache = { at: t, groups };
      return groups;
    },
    async focus(name) {
      const pids = members(await source.list(), name).map((x) => x.pid);
      if (!pids.length) throw closed();
      if (!(await source.focus(pids))) throw new Error('That program has no window to show.');
    },
    async end(name) {
      const procs = await source.list(); // fresh: the program may have closed since the list was drawn
      const all = members(procs, name);
      if (!all.length) throw closed();
      const self = dashyPids(procs, selfPid);
      const pids = all.filter((x) => !self.has(x.pid)).map((x) => x.pid);
      if (!pids.length) throw new Error("Rabtix can't close itself from here.");
      gen++; cache = null;
      let ended = 0, refused = 0;
      for (const pid of pids) {
        const r = await source.kill(pid);
        if (r === 'ended') ended++; else if (r === 'refused') refused++;
      }
      gen++; cache = null;
      if (!ended && refused) throw new Error("Windows didn't allow closing that program.");
      if (!ended) throw closed();
      return { ended, refused };
    },
  };
}

// In-memory stand-in for development and non-Windows machines.
export function fakeTaskSource(): TaskSource & { killed: number[]; focused: number[][] } {
  let procs: ProcInfo[] = [
    { pid: 4, ppid: 0, name: 'System', cpu: 0.2, memBytes: 30_000_000 },
    { pid: 500, ppid: 1, name: 'explorer', cpu: 1.1, memBytes: 150_000_000 },
    { pid: 600, ppid: 500, name: 'chrome', cpu: 6, memBytes: 420_000_000 },
    { pid: 601, ppid: 600, name: 'chrome', cpu: 2, memBytes: 210_000_000 },
    { pid: 602, ppid: 600, name: 'chrome', cpu: 1, memBytes: 180_000_000 },
    { pid: 700, ppid: 500, name: 'node', cpu: 0.5, memBytes: 90_000_000 },
    { pid: 800, ppid: 500, name: 'Spotify', cpu: 1.5, memBytes: 260_000_000 },
    { pid: 900, ppid: 500, name: 'notepad', cpu: 0, memBytes: 12_000_000 },
    { pid: 910, ppid: 500, name: 'Discord', cpu: 2.5, memBytes: 310_000_000 },
    { pid: 920, ppid: 1, name: 'svchost', cpu: 0.3, memBytes: 25_000_000 },
    { pid: 930, ppid: 1, name: 'updater', cpu: 45, memBytes: 398_000_000 },
  ];
  let tick = 0;
  const killed: number[] = [], focused: number[][] = [];
  return {
    killed, focused,
    list: async () => { tick++; return procs.map((x) => ({ ...x, cpu: Math.max(0, Math.round((x.cpu + ((tick + x.pid) % 5 - 2) * 0.1) * 10) / 10) })); },
    focus: async (pids) => { focused.push(pids); return true; },
    kill: async (pid) => {
      if (!procs.some((x) => x.pid === pid)) return 'gone';
      killed.push(pid);
      procs = procs.filter((x) => x.pid !== pid);
      return 'ended';
    },
  };
}
