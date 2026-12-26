import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createStartup, fakeStartup, STARTUP_PS1 } from '../src/startup.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { runPowerShell } from '../src/windowsApps.ts';
import { pickLanAddress, waitForAddress } from '../src/network.ts';
import { isRabtixRunning } from '../src/running.ts';
import { startServer } from '../src/server.ts';
import { CMDS, parseClientMsg } from '../src/protocol.ts';

const FAILED = "Couldn't change the Windows start-up setting.";
const decode = (input: string) => JSON.parse(Buffer.from(input.trim(), 'base64').toString('utf8'));
const elsewhere = join(tmpdir(), '..', 'somewhere-else', 'tmp'); // nothing under it

function rig(answer: (req: any) => string | Error = (r) => JSON.stringify({ ok: true, on: r.op === 'on', other: false }), folder = 'C:\\Users\\نور\\O\'Brien & 100%\\Rabtix') {
  const calls: { script: string; req: any; ms: number }[] = [];
  const startup = createStartup({
    folder, temp: elsewhere,
    run: async (script, ms, input) => {
      calls.push({ script, ms, req: decode(input!) });
      const a = answer(calls.at(-1)!.req);
      if (a instanceof Error) throw a;
      return a;
    },
  });
  return { startup, calls, folder };
}

test('startup: paths travel as base64 on stdin, never in the script; the answer is what was read back', async () => {
  const r = rig();
  assert.deepEqual(await r.startup.get(), { on: false, other: false });
  assert.deepEqual(await r.startup.set(true), { on: true, other: false });
  assert.deepEqual(await r.startup.set(false), { on: false, other: false });
  assert.deepEqual(r.calls.map((c) => c.req), ['get', 'on', 'off'].map((op) => ({ op, folder: r.folder })));
  for (const c of r.calls) {
    assert.equal(c.script, STARTUP_PS1);
    assert.ok(c.ms < 12_000);
  }
});

test('startup: every failure is the one plain message', async () => {
  for (const out of [new Error('spawn powershell.exe ENOENT C:\\x'), '', 'nonsense', '{"ok":false}', '{"ok":true}', '{"ok":true,"on":"yes","other":false}', '{"ok":true,"on":true}']) {
    const r = rig(() => out);
    await assert.rejects(r.startup.get(), { message: FAILED });
    await assert.rejects(r.startup.set(true), { message: FAILED });
  }
  assert.deepEqual(await rig(() => 'WARNING: x\r\n{"ok":true,"on":true,"other":false}\r\n').startup.get(), { on: true, other: false });
});

test('startup: a change that did not take is an error', async () => {
  for (const [on, reply] of [[true, { on: false, other: false }], [true, { on: false, other: true }], [false, { on: true, other: false }], [false, { on: false, other: true }]] as const) {
    await assert.rejects(rig(() => JSON.stringify({ ok: true, ...reply })).startup.set(on), { message: FAILED });
  }
});

test('startup: reads in flight are shared, but not with one asked for after a change', async () => {
  const ops: string[] = [];
  let on = false;
  const s = createStartup({ folder: '/d', temp: elsewhere, run: async (_s, _ms, input) => {
    const { op } = decode(input!);
    ops.push(op);
    await new Promise((r) => setTimeout(r, 10));
    if (op !== 'get') on = op === 'on';
    return JSON.stringify({ ok: true, on, other: false });
  } });
  const all = await Promise.all([s.get(), s.get(), s.set(true), s.get(), s.get()]);
  assert.deepEqual(ops, ['get', 'on', 'get']);
  assert.deepEqual(all.map((x) => x.on), [false, false, true, true, true]);
  await s.get();
  assert.equal(ops.length, 4, 'a finished read is not kept');
});

test('startup: the time limit counts from the request, waiting in the queue included', async () => {
  let t = 0;
  const limits: number[] = [];
  const s = createStartup({ folder: '/d', temp: elsewhere, now: () => t, run: async (_s, ms) => { limits.push(ms); t += limits.length === 1 ? 7000 : 2500; return '{"ok":true,"on":true,"other":false}'; } });
  const [a, b, c] = await Promise.allSettled([s.set(true), s.set(true), s.set(true)]);
  assert.deepEqual([a.status, b.status, c.status], ['fulfilled', 'fulfilled', 'rejected']);
  assert.deepEqual(limits, [10_000, 3000], 'the third had no time left and started nothing');
  assert.ok(limits[0] < 12_000);
});

test('startup: one call at a time, and a failed one does not block the next', async () => {
  const log: string[] = [];
  let n = 0;
  const s = createStartup({ folder: '/d', temp: elsewhere, run: async () => { const i = ++n; log.push(`start ${i}`); await new Promise((r) => setTimeout(r, 10)); log.push(`end ${i}`); if (i === 1) throw new Error('x'); return '{"ok":true,"on":true,"other":false}'; } });
  const [a, b] = await Promise.allSettled([s.set(true), s.get()]);
  assert.deepEqual([a.status, b.status], ['rejected', 'fulfilled']);
  assert.deepEqual(log, ['start 1', 'end 1', 'start 2', 'end 2']);
});

test('startup: a Rabtix folder inside the temporary folder cannot be turned on; off and get still work', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'dashy-temp-'));
  const inside = join(temp, 'Temp1_dashy.zip', 'Rabtix');
  mkdirSync(inside, { recursive: true });
  const link = join(mkdtempSync(join(tmpdir(), 'dashy-link-')), 'short');
  symlinkSync(temp, link); // the same folder under another name, as %TEMP% can be
  let ran = 0;
  const run = async (_s: string, _ms: number, input?: string) => { ran++; return JSON.stringify({ ok: true, on: decode(input!).op === 'on', other: false }); };
  for (const folder of [inside, join(link, 'Temp1_dashy.zip', 'Rabtix'), temp]) {
    const s = createStartup({ folder, temp: realpathSync(temp), run });
    await assert.rejects(s.set(true), { message: 'Move the Rabtix folder out of the temporary folder first.' });
    await assert.rejects(createStartup({ folder: inside, temp: link, run }).set(true), /temporary folder/);
    assert.equal(ran, 0);
    assert.equal((await s.set(false)).on, false);
    ran = 0;
  }
  assert.equal((await createStartup({ folder: `${temp}-not`, temp, run }).set(true)).on, true, 'a folder that only starts like it');
});

test('startup script: the shortcut, what counts as ours, and no path or WScript in it', () => {
  const open = STARTUP_PS1.indexOf('@"\n'), close = STARTUP_PS1.indexOf('\n"@');
  const cs = STARTUP_PS1.slice(open + 3, close);
  assert.ok(open > -1 && close > open && STARTUP_PS1.split('@"\n').length === 2);
  assert.ok(!cs.includes('$') && !cs.includes('`') && !/^\s+"@/m.test(STARTUP_PS1));
  assert.ok(!/nameof\(|\?\.|=>|out var|\$"/.test(cs));
  for (const s of ["'Rabtix.lnk'", "'Start Rabtix.bat'", '--startup', "GetFolderPath('Startup')", '[Console]::In.ReadToEnd()', 'FromBase64String']) assert.ok(STARTUP_PS1.includes(s), s);
  assert.ok(!STARTUP_PS1.includes('WScript'), 'WScript.Shell cannot save a path outside the code page');
  assert.match(cs, /IShellLinkW/);
  assert.match(cs, /SetShowCmd\(7\)/, 'starts minimised');
  assert.match(STARTUP_PS1, /\$req\.op -eq 'off'\) \{\s*if \(\[System\.IO\.File\]::Exists\(\$lnk\)\) \{ Remove-Item -LiteralPath \$lnk -Force \}/, 'any Rabtix.lnk is ours to remove');
  assert.match(STARTUP_PS1, /GetFolderPath\('Startup'\)\n\s*if \(-not \$dir\) \{ throw/, 'no Startup folder: fail, never a relative path');
  assert.match(STARTUP_PS1, /"other":/);
  assert.ok(!/Exception\.Message|\$_\.Message|\$_\.ToString/.test(STARTUP_PS1));
});

test('startup commands: get and set; unsupported elsewhere; FAKE keeps a switch in memory', async () => {
  const none = createDispatcher(fakeControls());
  assert.deepEqual(await none('startup.get'), { supported: false, on: false });
  await assert.rejects(none('startup.set', { on: true }), { message: "Start with Windows isn't available on this laptop." });
  const d = createDispatcher(fakeControls(), { startup: fakeStartup() });
  assert.deepEqual(await d('startup.get'), { supported: true, on: false });
  assert.deepEqual(await d('startup.set', { on: true }), { supported: true, on: true });
  assert.deepEqual(await d('startup.get'), { supported: true, on: true });
  const moved = createDispatcher(fakeControls(), { startup: { get: async () => ({ on: false, other: true }), set: async () => ({ on: false, other: false }) } });
  assert.deepEqual(await moved('startup.get'), { supported: true, on: false, other: true });
  for (const on of [undefined, 1, 'true']) await assert.rejects(d('startup.set', { on } as never), { message: 'Turn Start with Windows on or off.' });
  assert.ok(CMDS.includes('startup.get') && CMDS.includes('startup.set'));
  assert.equal(parseClientMsg('{"type":"cmd","id":1,"cmd":"startup.set","args":{"on":true}}')?.type, 'cmd');
});

test('waiting for the network: tried every 5 s, given up after 5 minutes', async () => {
  let t = 0, asked = 0;
  const pauses: number[] = [];
  const at = (ready: number) => () => (++asked, t >= ready ? { wifi: [{ family: 'IPv4', internal: false, address: '192.168.1.5' } as any] } : { lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' } as any] });
  const deps = { now: () => t, wait: async (ms: number) => { pauses.push(ms); t += ms; } };
  assert.equal(await waitForAddress({ ...deps, interfaces: at(0) }), '192.168.1.5');
  assert.equal(pauses.length, 0);
  assert.equal(await waitForAddress({ ...deps, interfaces: at(12_000) }), '192.168.1.5');
  assert.deepEqual(pauses, [5000, 5000, 5000]);
  t = 0; asked = 0;
  assert.equal(await waitForAddress({ ...deps, interfaces: at(Infinity) }), null);
  assert.deepEqual([t, asked], [300_000, 61]);
  assert.equal(pickLanAddress({}), null);
});

test('already running: true only for a Rabtix that accepts our code', async () => {
  const server = await startServer({ port: 0, keys: keys('right'), watch: { missed: () => [], status: () => ({ cpu: null, temp: null, battery: null, plugged: null }) } });
  assert.equal(await isRabtixRunning(server.port, 'right'), true);
  assert.equal(server.phones(), 0, 'not counted as a phone');
  const full = [];
  const { WebSocket } = await import('ws');
  for (let i = 0; i < 5; i++) {
    const w = new Phone(`ws://127.0.0.1:${server.port}`, 'right');
    await new Promise((r) => w.on('open', r));
    w.send(JSON.stringify({ type: 'hello', token: 'right', role: 'watch' }));
    await new Promise((r) => w.once('message', r));
    full.push(w);
  }
  assert.equal(await isRabtixRunning(server.port, 'right'), true, 'also with every watch place taken');
  assert.equal(await isRabtixRunning(server.port, 'wrong'), false);
  full.forEach((w) => w.terminate());
  await server.close();
  assert.equal(await isRabtixRunning(server.port, 'right'), false, 'nothing there');
  const other = new WebSocketServer({ port: 0 }); // something else that answers nothing
  await new Promise((r) => other.on('listening', r));
  assert.equal(await isRabtixRunning((other.address() as { port: number }).port, 'right', 100), false);
  other.clients.forEach((c) => c.terminate());
  await new Promise((r) => other.close(r));
});

test('Start Rabtix.bat: CRLF, the bundled node, arguments passed on, and no pause for a quiet --startup', () => {
  const bat = readFileSync(fileURLToPath(new URL('../windows/Start Rabtix.bat', import.meta.url)), 'utf8');
  assert.equal(bat.replace(/\r\n/g, '').includes('\n'), false, 'CRLF throughout');
  const lines = bat.split('\r\n');
  const node = lines.findIndex((l) => l.startsWith('"%~dp0node.exe" '));
  assert.ok(lines[node].endsWith(' src\\main.ts %*'));
  assert.equal(lines[node + 1], 'if /i "%~1"=="--startup" if "%errorlevel%"=="0" exit /b', 'right after node, so the code is its own');
  assert.ok(lines.indexOf('pause >nul') > node + 1, 'an error still waits to be read');
  assert.ok(lines.includes('cd /d "%~dp0agent"'));
});

// The fakes above stand in for runPowerShell, so they can't see what it refuses (execFile wants a whole-number time limit).
test('startup: get and set through the real runPowerShell, a stand-in powershell.exe on the PATH, and the real clock', { skip: process.platform === 'win32' }, async () => {
  const bin = mkdtempSync(join(tmpdir(), 'dashy-bin-'));
  writeFileSync(join(bin, 'powershell.exe'), `#!${process.execPath}
let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  const { op } = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8'));
  process.stdout.write(JSON.stringify({ ok: true, on: op === 'on', other: false }) + '\\n');
});
`);
  chmodSync(join(bin, 'powershell.exe'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = bin + delimiter + path;
  try {
    const d = createDispatcher(fakeControls(), { startup: createStartup({ run: runPowerShell, folder: '/d', temp: elsewhere }) });
    assert.deepEqual(await d('startup.get'), { supported: true, on: false });
    assert.deepEqual(await d('startup.set', { on: true }), { supported: true, on: true });
    assert.deepEqual(await d('startup.set', { on: false }), { supported: true, on: false });
  } finally { process.env.PATH = path; }
});

test('startup: the time limit handed on is a whole number', async () => {
  let t = 0.1;
  const limits: number[] = [];
  const s = createStartup({ folder: '/d', temp: elsewhere, now: () => (t += 0.3), run: async (_s, ms) => { limits.push(ms); return '{"ok":true,"on":false,"other":false}'; } });
  await s.get();
  assert.ok(Number.isInteger(limits[0]) && limits[0] > 0, String(limits[0]));
});

test('startup script: the shortcut starts Rabtix.exe; an old one to the .bat still counts and is rewritten', () => {
  assert.match(STARTUP_PS1, /\$exe = \[System\.IO\.Path\]::Combine\(\$folder, 'Rabtix\.exe'\)/);
  assert.match(STARTUP_PS1, /\$want = if \(\[System\.IO\.File\]::Exists\(\$exe\)\) \{ \$exe \} else \{ \$bat \}/, 'the .bat when antivirus removed the exe');
  assert.match(STARTUP_PS1, /IsOurs\(\$lnk, \$exe\) -or \[RabtixShortcut\]::IsOurs\(\$lnk, \$bat\)/);
  assert.match(STARTUP_PS1, /\$req\.op -eq 'refresh'\) \{\s*if \(\(Test-Ours\) -and -not \[RabtixShortcut\]::IsOurs\(\$lnk, \$want\)\) \{ \[RabtixShortcut\]::Create\(\$lnk, \$want, \$folder\) \}/);
  assert.match(STARTUP_PS1, /\[RabtixShortcut\]::Create\(\$lnk, \$want, \$folder\)\n/);
});

test('startup: refresh asks for the rewrite and nothing else', async () => {
  const r = rig();
  await r.startup.refresh();
  assert.deepEqual(r.calls.map((c) => c.req.op), ['refresh']);
});

test('startup script: a shortcut left from the old name is replaced, and goes when starting with Windows is switched', () => {
  assert.ok(STARTUP_PS1.includes("Combine($dir, 'Dashy.lnk')"));
  assert.match(STARTUP_PS1, /\$req\.op -eq 'refresh' -and \[System\.IO\.File\]::Exists\(\$old\)/);
  assert.match(STARTUP_PS1, /\(\$req\.op -eq 'on' -or \$req\.op -eq 'off'\) -and \[System\.IO\.File\]::Exists\(\$old\)/);
});
