// Programs with no window: which they are, what is normal for each, and when one is worth a look. The rules are pure
// (time, the sample of running programs and the signature check come in), so they run the same with FAKE=1.
import { dashyPids } from './tasks.ts';

export type SampleProc = { pid: number; ppid: number; name: string; cpuMs: number | null; mem: number | null; path: string | null }; // cpuMs: processor time used since it started
export type Sample = { at: number; procs: SampleProc[]; windows: number[]; gpu: { pid: number; engine: string; raw: number }[] | null }; // raw: 100 ns of engine time, counting up
export type Signature = { status: 'valid' | 'invalid' | 'unsigned' | 'unknown'; publisher: string | null; microsoft: boolean };
export type ScanResult = 'clean' | 'found' | 'missing' | 'off' | 'unreadable' | 'error';
export type Flags = { window: boolean; windows: boolean; odd: boolean };
export type Use = { cpu: number; mem: number; gpu: number | null }; // cpu and gpu in %, mem in bytes
export type ProgramInfo = Flags & {
  name: string; running: boolean; ignored: boolean; folder: string | null; publisher: string | null;
  signature: Signature['status']; startup: boolean | null; cpu: number | null; mem: number | null; gpu: number | null; normal: Use | null;
};
export type HiddenHub = {
  flags(name: string): Flags | undefined;
  info(name: string): Promise<ProgramInfo>;
  scan(name: string): Promise<{ result: ScanResult }>;
  normal(name: string, on: boolean): Promise<void>;
  normals(): string[];
};
export type HiddenDeps = {
  sample(): Promise<Sample>;
  sign(paths: string[]): Promise<Signature[]>;
  startup(path: string): Promise<boolean | null>;
  scan(path: string): Promise<ScanResult>;
  store?: { load(): unknown; save(state: unknown): void };
  alert(name: string, text: string): boolean; // false: not sent (switched off)
  now?: () => number;
  cores: number; totalMem: number; windir: string; selfPid?: number;
};

const EVERY = 60_000, GAP = 150_000, FOR = 5 * 60_000, JITTER = 1_000, DAY = 86_400_000;
const LIMIT = { cpu: 25, gpu: 40, mem: 15 } as const; // percent of the whole processor, of the graphics card, of all memory
const METRICS = ['cpu', 'gpu', 'mem'] as const;
type Metric = (typeof METRICS)[number];
const KNOWN_DAYS = 3, TIMES = 2, A_DAY = 3, MAX_PROGRAMS = 300, MAX_OK = 100, WEIGHT = 1440, SIGN_BATCH = 40, MAX_SEEN = 600;

const stripExe = (n: string) => n.replace(/\.exe$/i, '');
const keyOf = (n: string) => stripExe(n).toLowerCase();
const WINDOWS_NAMES = new Set(['svchost', 'explorer', 'lsass', 'csrss', 'services', 'winlogon', 'dwm', 'smss', 'wininit', 'taskhostw', 'runtimebroker', 'spoolsv', 'lsaiso', 'conhost', 'dllhost', 'sihost', 'fontdrvhost', 'ctfmon', 'searchindexer', 'taskmgr', 'rundll32']);
// Parts of Windows that have no file a program like Dashy can see.
const NO_FILE = new Set(['system', 'idle', 'registry', 'memory compression', 'memcompression', 'vmmem', 'vmmemwsl', 'secure system', 'csrss', 'smss', 'wininit', 'services', 'lsass', 'lsaiso']);
const under = (path: string, dir: string) => path.toLowerCase().startsWith(`${dir.toLowerCase()}\\`);
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('\\'));
const usualPlace = (path: string, windir: string) => folderOf(path).toLowerCase() === windir.toLowerCase()
  || ['System32', 'SysWOW64', 'WinSxS', 'SystemApps', 'ImmersiveControlPanel'].some((d) => under(path, `${windir}\\${d}`));

export type Program = { key: string; name: string; window: boolean; odd: boolean; dashy: boolean; paths: string[]; path: string | null; cpu: number | null; mem: number | null; memBytes: number | null; gpu: number | null }; // null: Windows doesn't say

// One sample, and the one before it for what was used in between, grouped by program.
export function analyse(prev: Sample | null, cur: Sample, o: { cores: number; totalMem: number; windir: string; selfPid: number }): Program[] {
  const ms = prev ? cur.at - prev.at : 0;
  const before = new Map(prev?.procs.map((p) => [p.pid, p]));
  const self = dashyPids(cur.procs, o.selfPid);
  const me = cur.procs.find((p) => p.pid === o.selfPid);
  const launcher = cur.procs.find((p) => p.pid === me?.ppid);
  if (launcher && keyOf(launcher.name) === 'dashy') self.add(launcher.pid);
  const windows = new Set(cur.windows);
  const by = new Map<string, Program & { pids: number[] }>();
  for (const p of cur.procs) {
    if (p.pid === 0) continue;
    const key = keyOf(p.name);
    let g = by.get(key);
    if (!g) by.set(key, (g = { key, name: stripExe(p.name), window: false, odd: false, dashy: true, paths: [], path: null, cpu: null, mem: null, memBytes: null, gpu: null, pids: [] }));
    g.pids.push(p.pid);
    if (windows.has(p.pid)) g.window = true;
    if (p.path && !g.paths.includes(p.path)) g.paths.push(p.path);
    if (self.has(p.pid)) continue; // Dashy's own processes are never counted
    g.dashy = false;
    const was = before.get(p.pid)?.cpuMs;
    // A process Windows won't let us read adds nothing; a new one counts from now on.
    if (ms > 0 && p.cpuMs !== null) g.cpu = (g.cpu ?? 0) + (typeof was === 'number' ? (Math.max(0, p.cpuMs - was) / (ms * o.cores)) * 100 : 0);
    if (p.mem !== null) g.memBytes = (g.memBytes ?? 0) + p.mem;
  }
  const engines = (s: Sample) => new Map((s.gpu ?? []).map((e) => [`${e.pid} ${e.engine}`, e.raw]));
  const old = prev?.gpu && cur.gpu ? engines(prev) : null;
  return [...by.values()].map(({ pids, ...g }) => {
    if (old && ms > 0) {
      const sums = new Map<string, number>();
      for (const e of cur.gpu!) {
        if (!pids.includes(e.pid) || self.has(e.pid)) continue;
        const was = old.get(`${e.pid} ${e.engine}`);
        sums.set(e.engine, (sums.get(e.engine) ?? 0) + (was === undefined ? 0 : (Math.max(0, e.raw - was) / (ms * 10_000)) * 100));
      }
      g.gpu = Math.min(100, Math.max(0, ...sums.values()));
    }
    const unusual = WINDOWS_NAMES.has(g.key) ? g.paths.find((x) => !usualPlace(x, o.windir)) : undefined;
    g.odd = unusual !== undefined;
    g.path = unusual ?? g.paths.find((x) => !under(x, o.windir)) ?? g.paths[0] ?? null;
    g.mem = g.memBytes === null ? null : (g.memBytes / o.totalMem) * 100;
    if (g.cpu !== null) g.cpu = Math.min(100, g.cpu);
    return g;
  });
}

type Rec = { key: string; name: string; path: string | null; last: number; day: number; days: number; n: number; cpu: number; mem: number; gpu: number; told?: number };
type Ok = { key: string; name: string; path: string | null };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isPath = (v: unknown) => v === null || typeof v === 'string';
const isRec = (r: unknown): r is Rec => isObject(r) && typeof r.key === 'string' && typeof r.name === 'string' && isPath(r.path)
  && ['last', 'day', 'days', 'n', 'cpu', 'mem', 'gpu'].every((k) => Number.isFinite(r[k]));
const isOk = (r: unknown): r is Ok => isObject(r) && typeof r.key === 'string' && typeof r.name === 'string' && isPath(r.path);
const list = (v: unknown) => (Array.isArray(v) ? v : []);

export function createHidden(d: HiddenDeps) {
  const now = d.now ?? Date.now;
  const selfPid = d.selfPid ?? process.pid;
  const loaded = d.store?.load();
  const file = isObject(loaded) ? loaded : {};
  const usage = new Map<string, Rec>(list(file.programs).filter(isRec).map((r) => [r.key, r]));
  let ok: Ok[] = list(file.ok).filter(isOk).slice(-MAX_OK);
  let sent: number[] = list(file.sent).filter(Number.isFinite) as number[];

  const toldNow = new Map<string, number>(); // until the program's record takes it
  const signs = new Map<string, Signature>(); // by lower-case path: a file is checked once a run
  const sign = async (paths: string[]) => {
    const want = [...new Set(paths)].filter((p) => !signs.has(p.toLowerCase()));
    if (!want.length) return;
    const got = await d.sign(want).catch(() => []);
    want.forEach((p, i) => { if (got[i]) signs.set(p.toLowerCase(), got[i]); });
    while (signs.size > 2000) signs.delete(signs.keys().next().value!);
  };
  const partOfWindows = (p: Program) => (p.paths.length
    ? p.paths.every((x) => under(x, d.windir) && signs.get(x.toLowerCase())?.microsoft === true)
    : NO_FILE.has(p.key));

  let prev: Sample | null = null;
  const running = new Map<string, Program>(); // the latest sample
  const seen = new Map<string, Program>(); // also those closed since: a notification can be tapped later
  const streak = new Map<string, number>(); // "metric key" -> since when it has been over
  const normalOf = (r: Rec | undefined) => (r && r.days >= KNOWN_DAYS ? r : null);
  const ignored = (key: string, path: string | null) => ok.some((x) => x.key === key && x.path?.toLowerCase() === path?.toLowerCase());
  const save = () => d.store?.save({ v: 1, programs: [...usage.values()], ok, sent });

  const judge = (p: Program, rec: Rec | undefined, from: number, t: number) => {
    const normal = normalOf(rec);
    for (const m of METRICS) {
      const id = `${m} ${p.key}`, v = p[m];
      if (p.window || p.dashy || partOfWindows(p) || v === null || v < LIMIT[m] || (normal && v < TIMES * normal[m])) { streak.delete(id); continue; }
      const since = streak.get(id) ?? from;
      streak.set(id, since);
      if (t - since < FOR - JITTER || ignored(p.key, p.path)) continue;
      sent = sent.filter((at) => at <= t && t - at < DAY);
      const told = toldNow.get(p.key) ?? rec?.told;
      if (sent.length >= A_DAY || (told !== undefined && t >= told && t - told < DAY)) continue;
      // a file still waiting to be checked may turn out to be part of Windows
      if (p.paths.some((x) => under(x, d.windir) && !signs.has(x.toLowerCase()))) continue;
      const what = m === 'cpu' ? 'CPU' : m === 'gpu' ? 'of the graphics card' : 'of memory';
      if (!d.alert(p.name, `An app with no window: ${p.name.slice(0, 100)} used ${Math.round(v)}% ${what} for 5 minutes.`)) continue;
      sent.push(t);
      toldNow.set(p.key, t);
    }
  };

  // Running mean, the newest counting for at least 1 in WEIGHT: about a day of minutes.
  const learn = (p: Program, t: number) => {
    if (p.cpu === null && p.mem === null) return; // nothing was measured
    let r = usage.get(p.key);
    const day = Math.floor(t / DAY);
    if (!r) usage.set(p.key, (r = { key: p.key, name: p.name, path: p.path, last: t, day, days: 1, n: 0, cpu: 0, mem: 0, gpu: 0 }));
    if (r.day !== day) { r.day = day; r.days++; }
    r.last = t; r.path = p.path;
    r.told = toldNow.get(p.key) ?? r.told;
    r.n = Math.min(r.n + 1, WEIGHT);
    for (const m of METRICS) if (p[m] !== null) r[m] += (p[m] - r[m]) / r.n;
  };

  const run = async () => {
    const cur = await d.sample();
    if (!cur.procs.length) return;
    if (prev && (cur.at < prev.at || cur.at - prev.at > GAP)) { prev = null; streak.clear(); } // it slept
    const programs = analyse(prev, cur, { cores: d.cores, totalMem: d.totalMem, windir: d.windir, selfPid });
    await sign(programs.flatMap((p) => p.paths.filter((x) => under(x, d.windir))).filter((x) => !signs.has(x.toLowerCase())).slice(0, SIGN_BATCH));
    const t = cur.at, from = prev?.at ?? t;
    running.clear();
    for (const p of programs) {
      running.set(p.key, p);
      seen.delete(p.key); seen.set(p.key, p);
      if (!prev) continue;
      const keep = !p.dashy && !partOfWindows(p);
      judge(p, usage.get(p.key), from, t); // against the normal learned before this minute
      if (keep) learn(p, t);
    }
    for (const id of [...streak.keys()]) if (!running.has(id.slice(id.indexOf(' ') + 1))) streak.delete(id);
    while (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value!);
    if (usage.size > MAX_PROGRAMS) for (const r of [...usage.values()].sort((a, b) => a.last - b.last).slice(0, usage.size - MAX_PROGRAMS)) usage.delete(r.key);
    if (prev) save();
    prev = cur;
  };

  let busy: Promise<void> | null = null, scanning = false;
  const tick = () => (busy ??= run().finally(() => { busy = null; }));

  const find = async (name: string) => {
    if (!prev) await tick();
    const key = keyOf(name), p = seen.get(key), r = usage.get(key);
    if (p) return { p, r, key, name: p.name, path: p.path };
    if (r) return { p: undefined, r, key, name: r.name, path: r.path };
    throw new Error('That program has already closed.');
  };

  return {
    tick,
    // Samples once a minute, less often should a sample ever be slow (never above about 1% of the time).
    start(): void {
      let timer: NodeJS.Timeout;
      const again = (ms: number) => { timer = setTimeout(step, ms); timer.unref(); };
      let first = true;
      const step = () => {
        const began = performance.now();
        void tick().catch(() => {}).then(() => { again(first ? 15_000 : Math.max(EVERY, Math.min(GAP - 30_000, (performance.now() - began) * 100))); first = false; });
      };
      again(5_000);
    },
    flags(name: string): Flags | undefined {
      const p = running.get(keyOf(name));
      return p && { window: p.window || p.dashy, windows: partOfWindows(p), odd: p.odd };
    },
    async info(name: string): Promise<ProgramInfo> {
      const f = await find(name);
      const live = running.get(f.key);
      const [startup] = await Promise.all([f.path ? d.startup(f.path).catch(() => null) : null, f.path ? sign([f.path, ...(f.p?.paths ?? [])]) : undefined]); // both are slow
      const s = f.path ? signs.get(f.path.toLowerCase()) : undefined;
      const n = normalOf(f.r);
      const one = (v: number | null | undefined) => (typeof v === 'number' ? Math.round(v * 10) / 10 : null);
      return {
        name: f.name, running: !!live, window: !!live?.window, windows: f.p ? partOfWindows(f.p) : false, odd: !!f.p?.odd, ignored: ignored(f.key, f.path),
        folder: f.path ? folderOf(f.path) : null, publisher: s?.publisher ?? null, signature: s?.status ?? 'unknown',
        startup,
        cpu: one(live?.cpu), mem: live?.memBytes ?? null, gpu: one(live?.gpu),
        normal: n ? { cpu: one(n.cpu)!, mem: Math.round((n.mem / 100) * d.totalMem), gpu: one(n.gpu) } : null,
      };
    },
    async scan(name: string): Promise<{ result: ScanResult }> {
      const { path } = await find(name);
      if (!path) return { result: 'unreadable' };
      if (scanning) throw new Error('A scan is already running.');
      scanning = true;
      try { return { result: await d.scan(path).catch(() => 'error' as const) }; } finally { scanning = false; }
    },
    async normal(name: string, on: boolean): Promise<void> {
      const key = keyOf(name);
      const mine = on ? await find(name) : null;
      ok = ok.filter((x) => x.key !== key);
      if (mine) ok = [...ok, { key, name: mine.name, path: mine.path }].slice(-MAX_OK);
      save();
    },
    normals: (): string[] => ok.map((x) => x.name),
  };
}

// Stand-ins for Windows (FAKE=1 and other systems): the pretend programs of the Tasks screen, one of them with no window and busy.
export function fakeHiddenDeps(now: () => number = Date.now): Omit<HiddenDeps, 'alert'> {
  const win = 'C:\\Windows';
  const made: [number, number, string, number, number, string | null, boolean][] = [ // pid, parent, name, CPU %, MB, file, window
    [4, 0, 'System', 0.2, 30, null, false], [500, 1, 'explorer', 1, 150, `${win}\\explorer.exe`, true],
    [600, 500, 'chrome', 6, 420, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', true],
    [800, 500, 'Spotify', 1.5, 260, 'C:\\Users\\you\\AppData\\Roaming\\Spotify\\Spotify.exe', true],
    [910, 500, 'Discord', 2.5, 310, 'C:\\Users\\you\\AppData\\Local\\Discord\\Discord.exe', false],
    [920, 1, 'svchost', 0.3, 25, `${win}\\System32\\svchost.exe`, false],
    [930, 1, 'updater', 45, 380, 'C:\\Users\\you\\AppData\\Local\\Temp\\updater\\updater.exe', false],
  ];
  const began = now();
  return {
    sample: async () => {
      const at = now();
      return {
        at, windows: made.filter((m) => m[6]).map((m) => m[0]), gpu: null,
        procs: made.map(([pid, ppid, name, cpu, mb, path]) => ({ pid, ppid, name, path, mem: mb * 1024 * 1024, cpuMs: (cpu / 100) * (at - began) * 8 })),
      };
    },
    sign: async (paths) => paths.map((p) => (under(p, win) ? { status: 'valid', publisher: 'Microsoft Windows', microsoft: true }
      : p.includes('updater') ? { status: 'unsigned', publisher: null, microsoft: false } : { status: 'valid', publisher: 'Example Software', microsoft: false })),
    startup: async (p) => p.includes('updater'),
    scan: async () => 'clean',
    cores: 8, totalMem: 16 * 1024 ** 3, windir: win, selfPid: -1,
  };
}
