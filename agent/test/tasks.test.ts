import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTasks, fakeTaskSource, type ProcInfo, type TaskSource, type KillResult } from '../src/tasks.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { CMDS } from '../src/protocol.ts';

const p = (pid: number, name: string, o: Partial<ProcInfo> = {}): ProcInfo => ({ pid, ppid: 1, name, cpu: 0, memBytes: 0, ...o });

// A source over a hand-made list; kill results can be scripted per pid.
const src = (procs: ProcInfo[], kills: Record<number, KillResult> = {}, focusOk = true) => {
  const s = { reads: 0, killed: [] as number[], focused: [] as number[][], procs } as any;
  const source: TaskSource = {
    list: async () => { s.reads++; return s.procs; },
    focus: async (pids) => { s.focused.push(pids); return focusOk; },
    kill: async (pid) => { s.killed.push(pid); return kills[pid] ?? 'ended'; },
  };
  return { s, source };
};

test('list groups processes by name ignoring case and .exe, sums cpu (1 decimal) and memory, counts them', async () => {
  const { source } = src([p(10, 'Chrome.exe', { cpu: 1.04, memBytes: 100 }), p(11, 'chrome', { cpu: 2.02, memBytes: 50 }), p(12, 'CHROME.EXE', { cpu: 0.01, memBytes: 25 }), p(13, 'notepad.exe', { memBytes: 5 })]);
  const g = await createTasks({ source, selfPid: 999 }).list();
  assert.deepEqual(g.find((x) => x.name === 'Chrome'), { name: 'Chrome', count: 3, cpu: 3.1, mem: 175, canEnd: true });
  assert.equal(g.find((x) => x.name === 'notepad')?.count, 1);
});

test('list leaves out pid 0 (System Idle Process), sorts by cpu then memory and returns at most 200 groups', async () => {
  const { source } = src([p(0, 'System Idle Process', { cpu: 99 }), p(1, 'a', { cpu: 1, memBytes: 5 }), p(2, 'b', { cpu: 5 }), p(3, 'c', { cpu: 1, memBytes: 9 })]);
  assert.deepEqual((await createTasks({ source, selfPid: 999 }).list()).map((x) => x.name), ['b', 'c', 'a']);
  const many = Array.from({ length: 300 }, (_, i) => p(i + 1, `app${i}`, { cpu: i }));
  const out = await createTasks({ source: src(many).source, selfPid: 999 }).list();
  assert.equal(out.length, 200);
  assert.equal(out[0].name, 'app299');
});

test('list is cached for ttlMs: two calls inside it read the source once, a call after it reads again', async () => {
  const { s, source } = src([p(1, 'a')]);
  let t = 0;
  const hub = createTasks({ source, selfPid: 999, now: () => t });
  await hub.list(); t = 1000; await hub.list();
  assert.equal(s.reads, 1);
  t = 1600; await hub.list();
  assert.equal(s.reads, 2);
});

test('Rabtix itself: the agent pid and its descendants (by ppid) make canEnd false for a group made only of them', async () => {
  const { source } = src([p(100, 'node', { ppid: 1 }), p(101, 'powershell', { ppid: 100 }), p(102, 'conhost', { ppid: 101 }), p(200, 'explorer', { ppid: 1 })]);
  const g = await createTasks({ source, selfPid: 100 }).list();
  const by = (n: string) => g.find((x) => x.name === n)!;
  assert.equal(by('node').canEnd, false);
  assert.equal(by('powershell').canEnd, false);
  assert.equal(by('conhost').canEnd, false);
  assert.equal(by('explorer').canEnd, true);
});

test('a group that mixes Rabtix and other processes (3 node: one is the agent) is endable', async () => {
  const { source } = src([p(100, 'node'), p(300, 'node'), p(301, 'node')]);
  const g = await createTasks({ source, selfPid: 100 }).list();
  assert.equal(g[0].count, 3);
  assert.equal(g[0].canEnd, true);
});

test('end kills every non-Rabtix pid of the group, never the agent, and returns { ended, refused }', async () => {
  const { s, source } = src([p(100, 'node'), p(101, 'node', { ppid: 100 }), p(300, 'Node.exe'), p(301, 'node'), p(5, 'other')]);
  const r = await createTasks({ source, selfPid: 100 }).end('node');
  assert.deepEqual(r, { ended: 2, refused: 0 });
  assert.deepEqual(s.killed.sort(), [300, 301]);
});

test('end on a group of only Rabtix processes rejects with "Rabtix can\'t close itself from here."', async () => {
  const { s, source } = src([p(100, 'node'), p(101, 'powershell', { ppid: 100 })]);
  const hub = createTasks({ source, selfPid: 100 });
  await assert.rejects(hub.end('node'), /^Error: Rabtix can't close itself from here\.$/);
  await assert.rejects(hub.end('powershell'), /Rabtix can't close itself/);
  assert.deepEqual(s.killed, []);
});

test('end when every kill is refused rejects with "Windows didn\'t allow closing that program."; when some are refused it still resolves with refused > 0', async () => {
  const all = src([p(1, 'x'), p(2, 'x')], { 1: 'refused', 2: 'refused' });
  await assert.rejects(createTasks({ source: all.source, selfPid: 999 }).end('x'), /^Error: Windows didn't allow closing that program\.$/);
  const some = src([p(1, 'x'), p(2, 'x')], { 2: 'refused' });
  assert.deepEqual(await createTasks({ source: some.source, selfPid: 999 }).end('x'), { ended: 1, refused: 1 });
  const gone = src([p(1, 'x'), p(2, 'x')], { 1: 'gone', 2: 'gone' });
  await assert.rejects(createTasks({ source: gone.source, selfPid: 999 }).end('x'), /already closed/);
});

test('end for a name that is no longer running rejects with "That program has already closed."', async () => {
  const { s, source } = src([p(1, 'a')]);
  const hub = createTasks({ source, selfPid: 999 });
  await hub.list();
  s.procs = []; // closed between the list and the tap: end must re-read, not trust the cache
  await assert.rejects(hub.end('a'), /^Error: That program has already closed\.$/);
});

test('focus passes the group\'s pids to the source; false from the source rejects with "That program has no window to show."; an unknown name rejects with "That program has already closed."', async () => {
  const ok = src([p(1, 'Calc.exe'), p(2, 'calc'), p(3, 'z')]);
  await createTasks({ source: ok.source, selfPid: 999 }).focus('calc');
  assert.deepEqual(ok.s.focused, [[1, 2]]);
  const no = src([p(1, 'calc')], {}, false);
  await assert.rejects(createTasks({ source: no.source, selfPid: 999 }).focus('calc'), /^Error: That program has no window to show\.$/);
  await assert.rejects(createTasks({ source: ok.source, selfPid: 999 }).focus('nothing'), /^Error: That program has already closed\.$/);
});

test('fakeTaskSource has about ten processes and records kills and focus', async () => {
  const f = fakeTaskSource();
  const l = await f.list();
  assert.ok(l.length >= 8 && l.some((x) => x.name === 'node') && l.filter((x) => x.name === 'chrome').length >= 2);
  await f.focus([1]); await f.kill(l[0].pid);
  assert.deepEqual(f.focused, [[1]]);
  assert.deepEqual(f.killed, [l[0].pid]);
});

test('dispatcher: tasks.* validate name, route to the hub, cooldown applies to a second end of the same program within 5 s, and a missing hub says so', async () => {
  const { s, source } = src([p(1, 'a'), p(2, 'b'), p(3, 'a')]);
  let t = 0;
  const d = createDispatcher(fakeControls(), { now: () => t, tasks: createTasks({ source, selfPid: 999, now: () => t }) });
  assert.ok(CMDS.includes('tasks.list') && CMDS.includes('tasks.focus') && CMDS.includes('tasks.end'));
  assert.equal(((await d('tasks.list')) as any[]).length, 2);
  await assert.rejects(d('tasks.end', {}), /Which program\?/);
  await assert.rejects(d('tasks.end', { name: '' }), /Which program\?/);
  await assert.rejects(d('tasks.focus', { name: 'x'.repeat(201) }), /Which program\?/);
  await assert.rejects(d('tasks.focus', { name: 5 as any }), /Which program\?/);
  await d('tasks.focus', { name: 'a' });
  assert.deepEqual(s.focused, [[1, 3]]);
  assert.deepEqual(await d('tasks.end', { name: 'A' }), { ended: 2, refused: 0 }); // returns the hub's value
  await assert.rejects(d('tasks.end', { name: 'a' }), /wait a few seconds/);
  await d('tasks.end', { name: 'b' }); // another program is not held back
  t = 6000; s.procs = []; // everything has closed by now
  await assert.rejects(d('tasks.end', { name: 'a' }), /already closed/);
  await assert.rejects(createDispatcher(fakeControls())('tasks.list'), /Tasks are not available on this laptop\./);
});

test('the command shell that started Rabtix (cmd.exe parent) is protected, with its console host; an unrelated cmd stays endable', async () => {
  const { source } = src([p(50, 'cmd.exe', { ppid: 1 }), p(51, 'conhost.exe', { ppid: 50 }), p(100, 'node.exe', { ppid: 50 }), p(60, 'cmd.exe', { ppid: 1 }), p(200, 'explorer.exe', { ppid: 1 })]);
  const g = await createTasks({ source, selfPid: 100 }).list();
  const by = (n: string) => g.find((x) => x.name === n)!;
  assert.equal(by('conhost').canEnd, false);
  assert.equal(by('node').canEnd, false);
  assert.equal(by('cmd').canEnd, true); // pid 60 is not Rabtix's, so the group is mixed: ending it skips pid 50
  const { source: s2, s } = (() => { const r = src([p(50, 'cmd.exe'), p(51, 'conhost.exe', { ppid: 50 }), p(100, 'node.exe', { ppid: 50 })]); return { source: r.source, s: r.s }; })();
  const hub = createTasks({ source: s2, selfPid: 100 });
  await assert.rejects(hub.end('conhost'), /can't close itself/);
  await assert.rejects(hub.end('cmd'), /can't close itself/);
  assert.deepEqual(s.killed, []);
});

test('an explorer.exe parent (double-click start) is not protected', async () => {
  const { source } = src([p(500, 'explorer.exe', { ppid: 1 }), p(100, 'node.exe', { ppid: 500 }), p(101, 'conhost.exe', { ppid: 100 })]);
  const g = await createTasks({ source, selfPid: 100 }).list();
  const by = (n: string) => g.find((x) => x.name === n)!;
  assert.equal(by('explorer').canEnd, true);
  assert.equal(by('node').canEnd, false);
  assert.equal(by('conhost').canEnd, false);
});

test('a list that began before an end does not refill the cache with the pre-kill list', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let procs = [p(300, 'x'), p(301, 'y')];
  let slowNext = true;
  const source: TaskSource = {
    list: async () => { const snap = procs.map((x) => ({ ...x })); if (slowNext) { slowNext = false; await gate; } return snap; },
    focus: async () => true,
    kill: async (pid) => { procs = procs.filter((x) => x.pid !== pid); return 'ended'; },
  };
  const hub = createTasks({ source, selfPid: 999 });
  const inflight = hub.list(); // reads [x, y], then waits
  await new Promise((r) => setTimeout(r, 5));
  await hub.end('x');
  release();
  await inflight;
  assert.deepEqual((await hub.list()).map((g) => g.name), ['y']);
});
