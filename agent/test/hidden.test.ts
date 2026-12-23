import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHidden, fakeHiddenDeps, type Sample, type SampleProc, type Signature } from '../src/hidden.ts';
import { parseSample, parseSigns } from '../src/windowsHidden.ts';
import { createAlerts } from '../src/alerts.ts';
import { createDispatcher } from '../src/controls.ts';
import { COMMAND_TIMEOUTS_MS } from '../src/server.ts';

const MIN = 60_000, DAY = 86_400_000, GB = 1024 ** 3;
type Spec = { name: string; pid: number; ppid?: number; cpu?: number; mem?: number; gpu?: number; path?: string | null; window?: boolean };

// A fake laptop: 4 cores, 16 GB. `cpu` is the share of the whole processor the program uses until changed.
function rig(o: { store?: unknown; signs?: Record<string, Partial<Signature>>; on?: boolean } = {}) {
  let t = 1_000 * DAY;
  let specs: Spec[] = [];
  const used = new Map<number, { cpu: number; gpu: number }>();
  const said: { name: string; text: string }[] = [], asked: string[][] = [];
  let saved: unknown = o.store;
  let at = t;
  const sample = async (): Promise<Sample> => {
    const passed = t - at; at = t;
    const procs: SampleProc[] = specs.map((s) => {
      const u = used.get(s.pid) ?? { cpu: 0, gpu: 0 };
      u.cpu += ((s.cpu ?? 0) / 100) * passed * 4; u.gpu += ((s.gpu ?? 0) / 100) * passed * 10_000;
      used.set(s.pid, u);
      return { pid: s.pid, ppid: s.ppid ?? 1, name: s.name, cpuMs: u.cpu, mem: (s.mem ?? 0.1) * GB, path: s.path === undefined ? `C:\\Apps\\${s.name}.exe` : s.path };
    });
    return { at: t, procs, windows: specs.filter((s) => s.window).map((s) => s.pid), gpu: specs.map((s) => ({ pid: s.pid, engine: '3d', raw: used.get(s.pid)!.gpu })) };
  };
  const hub = createHidden({
    sample,
    sign: async (paths) => { asked.push(paths); return paths.map((p) => ({ status: 'valid' as const, publisher: 'Acme', microsoft: false, ...o.signs?.[p] })); },
    startup: async () => true, scan: async () => 'clean',
    store: { load: () => saved, save: (s) => { saved = JSON.parse(JSON.stringify(s)); } },
    alert: (name, text) => { if (o.on === false) return false; said.push({ name, text }); return true; },
    now: () => t, cores: 4, totalMem: 16 * GB, windir: 'C:\\Windows', selfPid: 100,
  });
  const run = async (minutes: number) => { for (let i = 0; i < minutes; i++) { t += MIN; await hub.tick(); } };
  return { hub, run, said, asked, saved: () => saved as any, set: (s: Spec[]) => { specs = s; }, skip: (ms: number) => { t += ms; }, start: () => hub.tick() };
}
const hog: Spec = { name: 'updater.exe', pid: 7, cpu: 45 };

test('a hidden program over the limit for 5 minutes in a row is said once, in these words', async () => {
  const r = rig(); r.set([hog]); await r.start();
  await r.run(4); assert.equal(r.said.length, 0);
  await r.run(1);
  assert.deepEqual(r.said, [{ name: 'updater', text: 'An app with no window: updater used 45% CPU for 5 minutes.' }]);
  await r.run(60); assert.equal(r.said.length, 1);
});

test('graphics at 40% and memory at 15% count too', async () => {
  const r = rig(); r.set([{ name: 'g', pid: 1, gpu: 55 }, { name: 'm', pid: 2, mem: 3.2 }]); await r.start(); await r.run(5);
  assert.deepEqual(r.said.map((s) => s.text), ['An app with no window: g used 55% of the graphics card for 5 minutes.', 'An app with no window: m used 20% of memory for 5 minutes.']);
});

test('under the limit, a window (on any process of the program), a dip and a sleep all keep it quiet', async () => {
  const r = rig(); r.set([{ name: 'low', pid: 1, cpu: 24 }, { name: 'shown', pid: 2, cpu: 90 }, { name: 'shown', pid: 3, window: true }]);
  await r.start(); await r.run(10); assert.equal(r.said.length, 0);
  r.set([hog]); await r.run(4); r.set([{ ...hog, cpu: 1 }]); await r.run(1); r.set([hog]); await r.run(4);
  r.skip(3_600_000); await r.run(4);
  assert.equal(r.said.length, 0);
});

test('after 3 days known it must also be twice its normal', async () => {
  const r = rig(); r.set([{ ...hog, cpu: 30 }]); await r.start(); await r.run(5); assert.equal(r.said.length, 1);
  for (let d = 0; d < 3; d++) { r.skip(DAY); await r.run(10); }
  const before = r.said.length;
  r.skip(DAY); await r.run(10); assert.equal(r.said.length, before, '30% is its normal now');
  r.set([{ ...hog, cpu: 70 }]); r.skip(DAY); await r.run(7); assert.equal(r.said.length, before + 1);
});

test('at most one a program a day and three a day in all', async () => {
  const r = rig(); r.set([1, 2, 3, 4, 5].map((i) => ({ name: `p${i}`, pid: i, cpu: 26 }))); await r.start(); await r.run(30);
  assert.equal(r.said.length, 3);
});

test('never for Dashy or its helpers, parts of Windows, or when the alert is switched off', async () => {
  const sys = 'C:\\Windows\\System32\\svchost.exe';
  const r = rig({ signs: { [sys]: { microsoft: true } } });
  r.set([{ name: 'node', pid: 100, cpu: 30 }, { name: 'powershell', pid: 101, ppid: 100, cpu: 30 }, { name: 'svchost', pid: 5, cpu: 30, path: sys }, { name: 'System', pid: 4, cpu: 30, path: null }]);
  await r.start(); await r.run(8);
  assert.equal(r.said.length, 0);
  assert.equal(r.hub.flags('svchost')?.windows, true);
  assert.equal(r.asked.flat().length, 1, 'only files under the Windows folder are checked in passing, once');
  const off = rig({ on: false }); off.set([hog]); await off.start(); await off.run(8); assert.equal(off.said.length, 0);
});

test('window, Part of Windows and the unusual-place mark', async () => {
  const r = rig({ signs: { 'C:\\Windows\\explorer.exe': { microsoft: true } } });
  r.set([{ name: 'explorer', pid: 1, path: 'C:\\Windows\\explorer.exe', window: true }, { name: 'svchost', pid: 2, path: 'C:\\Users\\a\\AppData\\svchost.exe' }, { name: 'dwm', pid: 3, path: 'C:\\Windows\\Temp\\dwm.exe' }, { name: 'lsass', pid: 4, path: null }]);
  await r.start();
  assert.deepEqual(r.hub.flags('explorer'), { window: true, windows: true, odd: false });
  assert.deepEqual(r.hub.flags('svchost'), { window: false, windows: false, odd: true });
  assert.equal(r.hub.flags('dwm')!.odd, true);
  assert.equal(r.hub.flags('lsass')!.odd, false);
  assert.equal(r.hub.flags('nothing'), undefined);
});

test('details, scanning and "this is normal" by name only', async () => {
  const r = rig(); r.set([hog, { name: 'locked', pid: 9, path: null }]); await r.start(); await r.run(2);
  assert.deepEqual(await r.hub.info('updater'), {
    name: 'updater', running: true, window: false, windows: false, odd: false, ignored: false, folder: 'C:\\Apps', publisher: 'Acme', signature: 'valid', startup: true,
    cpu: 45, mem: 0.1 * GB, gpu: 0, normal: null,
  });
  assert.equal((await r.hub.info('locked')).folder, null);
  assert.deepEqual(await r.hub.scan('updater'), { result: 'clean' });
  assert.deepEqual(await r.hub.scan('locked'), { result: 'unreadable' });
  await assert.rejects(() => r.hub.info('gone'), /already closed/);
  await r.hub.normal('updater', true);
  assert.deepEqual(r.hub.normals(), ['updater']);
  await r.run(10); assert.equal(r.said.length, 0);
  // remembered over a restart, only for that path
  const again = rig({ store: r.saved() }); again.set([{ ...hog, path: 'C:\\Elsewhere\\updater.exe' }]); await again.start(); await again.run(5);
  assert.equal(again.said.length, 1);
  await r.hub.normal('updater', false); await r.run(2); assert.equal(r.said.length, 1);
  // closed since the notification: the details are still there
  r.set([{ name: 'other', pid: 2 }]); await r.run(1);
  assert.equal((await r.hub.info('updater')).running, false);
});

test('usage is bounded to 300 programs and a damaged file starts again', async () => {
  const r = rig({ store: { programs: 'no', ok: 5 } }); r.set(Array.from({ length: 320 }, (_, i) => ({ name: `p${i}`, pid: i + 1 }))); await r.start(); await r.run(2);
  assert.equal(r.saved().programs.length, 300);
});

test('parsing what the helper sends', () => {
  const s = parseSample({ procs: [[5, 1, 'a.exe', 1000, 2048, 'C:\\a.exe'], [6, 1, 'b.exe', null, null, null], ['x']], windows: [5, 'y'], gpu: [['pid_5_luid_0_phys_0_eng_0_engtype_3d', 10], ['pid_5_luid_1_phys_0_eng_0_engtype_3d', 5], ['nonsense', 1]] }, 7);
  assert.equal(s.procs.length, 2);
  assert.deepEqual(s.procs[1], { pid: 6, ppid: 1, name: 'b.exe', cpuMs: null, mem: null, path: null });
  assert.deepEqual(s.windows, [5]);
  assert.deepEqual(s.gpu, [{ pid: 5, engine: '3d', raw: 15 }]);
  assert.equal(parseSample(null, 7).procs.length, 0);
  assert.deepEqual(parseSigns('[{"status":"Valid","subject":"CN=Microsoft Windows, O=Microsoft Corporation, C=US"},{"status":"NotSigned","subject":null},{"status":"HashMismatch","subject":"CN=\\"Acme, Inc\\", O=x"}]', 4), [
    { status: 'valid', publisher: 'Microsoft Windows', microsoft: true }, { status: 'unsigned', publisher: null, microsoft: false },
    { status: 'invalid', publisher: 'Acme, Inc', microsoft: false }, { status: 'unknown', publisher: null, microsoft: false },
  ]);
});

test('the alert engine: a new kind with the program name, on by default, its own switch', () => {
  const got: any[] = [];
  const a = createAlerts({ saveSettings: () => {}, name: 'pc', startId: 0 });
  a.onAlert((x) => got.push(x));
  assert.equal(a.get().settings.hidden.on, true);
  assert.equal(a.hidden('x', 'An app with no window: x used 45% CPU for 5 minutes.'), true);
  assert.equal(got[0].kind, 'hidden'); assert.equal(got[0].title, 'Worth a look'); assert.equal(got[0].name, 'x');
  a.set({ hidden: { on: false } });
  assert.equal(a.hidden('x', 't'), false);
  assert.equal(got.length, 1);
});

test('the pretend laptop has a hidden program that gets said', async () => {
  let t = 0; const said: string[] = [];
  const hub = createHidden({ ...fakeHiddenDeps(() => t), alert: (n) => (said.push(n), true), now: () => t });
  for (let i = 0; i < 8; i++) { await hub.tick(); t += MIN; }
  assert.deepEqual(said, ['updater']);
});

test('a program Windows does not let Dashy measure shows no numbers and teaches nothing', async () => {
  const kept: any[] = [];
  let at = 1_000 * DAY;
  const hub = createHidden({
    sample: async () => ({ at, procs: [{ pid: 9, ppid: 1, name: 'service', cpuMs: null, mem: null, path: null }], windows: [], gpu: null }),
    sign: async () => [], startup: async () => null, scan: async () => 'clean', store: { load: () => null, save: (s) => kept.push(s) },
    alert: () => true, now: () => at, cores: 4, totalMem: 16 * GB, windir: 'C:\\Windows', selfPid: 100,
  });
  for (let i = 0; i < 3; i++) { await hub.tick(); at += MIN; }
  const info = await hub.info('service');
  assert.deepEqual([info.running, info.cpu, info.mem], [true, null, null]);
  assert.deepEqual(kept.at(-1).programs, []);
});

test('the laptop waits longer than its own scripts and less than the phone', () => {
  assert.ok(COMMAND_TIMEOUTS_MS['tasks.info']! > 30_000 && COMMAND_TIMEOUTS_MS['tasks.info']! < 45_000);
  assert.ok(COMMAND_TIMEOUTS_MS['tasks.scan']! > 110_000 && COMMAND_TIMEOUTS_MS['tasks.scan']! < 150_000);
});

test('lists that PowerShell 5.1 wraps as value and Count are read too', () => {
  const s = parseSample({ procs: { value: [[5, 1, 'a', 1, 2, null]], Count: 1 }, windows: { value: [5], Count: 1 }, gpu: { value: [{ value: ['pid_5_luid_0_phys_0_eng_0_engtype_3d', 10], Count: 2 }], Count: 1 } }, 7);
  assert.equal(s.procs[0].name, 'a');
  assert.deepEqual(s.windows, [5]);
  assert.deepEqual(s.gpu, [{ pid: 5, engine: '3d', raw: 10 }]);
});

test('End task is refused for a look-alike of a part of Windows', async () => {
  const ended: string[] = [];
  const go = createDispatcher({} as any, {
    tasks: { list: async () => [], focus: async () => {}, end: async (n) => { ended.push(n); return { ended: 1, refused: 0 }; } },
    hidden: { flags: (n: string) => ({ window: false, windows: false, odd: n === 'explorer' }) } as any,
  });
  await assert.rejects(async () => go('tasks.end', { name: 'explorer' }), /same name/);
  await go('tasks.end', { name: 'updater' });
  assert.deepEqual(ended, ['updater']);
});
