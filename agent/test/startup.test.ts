import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createStartup, fakeStartup, STARTUP_PS1 } from '../src/startup.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { pickLanAddress, waitForAddress } from '../src/network.ts';
import { isDashyRunning } from '../src/running.ts';
import { startServer } from '../src/server.ts';
import { CMDS, parseClientMsg } from '../src/protocol.ts';

const FAILED = "Couldn't change the Windows start-up setting.";
const decode = (input: string) => JSON.parse(Buffer.from(input.trim(), 'base64').toString('utf8'));
const elsewhere = join(tmpdir(), '..', 'somewhere-else', 'tmp'); // nothing under it

function rig(answer: (req: any) => string | Error = (r) => JSON.stringify({ ok: true, on: r.op === 'on' }), folder = 'C:\\Users\\نور\\O\'Brien & 100%\\Dashy') {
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
  assert.equal(await r.startup.get(), false);
  assert.equal(await r.startup.set(true), true);
  assert.equal(await r.startup.set(false), false);
  assert.deepEqual(r.calls.map((c) => c.req), ['get', 'on', 'off'].map((op) => ({ op, folder: r.folder })));
  for (const c of r.calls) {
    assert.equal(c.script, STARTUP_PS1);
    assert.ok(c.ms < 12_000);
  }
});

test('startup: every failure is the one plain message', async () => {
  for (const out of [new Error('spawn powershell.exe ENOENT C:\\x'), '', 'nonsense', '{"ok":false}', '{"ok":true}', '{"ok":true,"on":"yes"}']) {
    const r = rig(() => out);
    await assert.rejects(r.startup.get(), { message: FAILED });
    await assert.rejects(r.startup.set(true), { message: FAILED });
  }
  assert.equal(await rig(() => 'WARNING: x\r\n{"ok":true,"on":true}\r\n').startup.get(), true);
});

test('startup: one call at a time, and a failed one does not block the next', async () => {
  const log: string[] = [];
  let n = 0;
  const s = createStartup({ folder: '/d', temp: elsewhere, run: async () => { const i = ++n; log.push(`start ${i}`); await new Promise((r) => setTimeout(r, 10)); log.push(`end ${i}`); if (i === 1) throw new Error('x'); return '{"ok":true,"on":true}'; } });
  const [a, b] = await Promise.allSettled([s.set(true), s.get()]);
  assert.deepEqual([a.status, b.status], ['rejected', 'fulfilled']);
  assert.deepEqual(log, ['start 1', 'end 1', 'start 2', 'end 2']);
});

test('startup: a Dashy folder inside the temporary folder cannot be turned on; off and get still work', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'dashy-temp-'));
  const inside = join(temp, 'Temp1_dashy.zip', 'Dashy');
  mkdirSync(inside, { recursive: true });
  const link = join(mkdtempSync(join(tmpdir(), 'dashy-link-')), 'short');
  symlinkSync(temp, link); // the same folder under another name, as %TEMP% can be
  let ran = 0;
  const run = async () => { ran++; return '{"ok":true,"on":false}'; };
  for (const folder of [inside, join(link, 'Temp1_dashy.zip', 'Dashy'), temp]) {
    const s = createStartup({ folder, temp: realpathSync(temp), run });
    await assert.rejects(s.set(true), { message: 'Move the Dashy folder out of the temporary folder first.' });
    await assert.rejects(createStartup({ folder: inside, temp: link, run }).set(true), /temporary folder/);
    assert.equal(ran, 0);
    assert.equal(await s.set(false), false);
    ran = 0;
  }
  assert.equal(await createStartup({ folder: `${temp}-not`, temp, run }).set(true), false, 'a folder that only starts like it');
});

test('startup script: the shortcut, what counts as ours, and no path or WScript in it', () => {
  const open = STARTUP_PS1.indexOf('@"\n'), close = STARTUP_PS1.indexOf('\n"@');
  const cs = STARTUP_PS1.slice(open + 3, close);
  assert.ok(open > -1 && close > open && STARTUP_PS1.split('@"\n').length === 2);
  assert.ok(!cs.includes('$') && !cs.includes('`') && !/^\s+"@/m.test(STARTUP_PS1));
  assert.ok(!/nameof\(|\?\.|=>|out var|\$"/.test(cs));
  for (const s of ["'Dashy.lnk'", "'Start Dashy.bat'", '--startup', "GetFolderPath('Startup')", '[Console]::In.ReadToEnd()', 'FromBase64String']) assert.ok(STARTUP_PS1.includes(s), s);
  assert.ok(!STARTUP_PS1.includes('WScript'), 'WScript.Shell cannot save a path outside the code page');
  assert.match(cs, /IShellLinkW/);
  assert.match(cs, /SetShowCmd\(7\)/, 'starts minimised');
  assert.match(STARTUP_PS1, /\$req\.op -eq 'off'\) \{\s*if \(Test-Ours\) \{ Remove-Item -LiteralPath \$lnk -Force \}/, 'off removes only our own');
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

test('already running: true only for a Dashy that accepts our code', async () => {
  const server = await startServer({ port: 0, token: 'right', watch: { missed: () => [], status: () => ({ cpu: null, temp: null, battery: null, plugged: null }) } });
  assert.equal(await isDashyRunning(server.port, 'right'), true);
  assert.equal(server.phones(), 0, 'not counted as a phone');
  const full = [];
  const { WebSocket } = await import('ws');
  for (let i = 0; i < 5; i++) {
    const w = new WebSocket(`ws://127.0.0.1:${server.port}`);
    await new Promise((r) => w.on('open', r));
    w.send(JSON.stringify({ type: 'hello', token: 'right', role: 'watch' }));
    await new Promise((r) => w.once('message', r));
    full.push(w);
  }
  assert.equal(await isDashyRunning(server.port, 'right'), true, 'also with every watch place taken');
  assert.equal(await isDashyRunning(server.port, 'wrong'), false);
  full.forEach((w) => w.terminate());
  await server.close();
  assert.equal(await isDashyRunning(server.port, 'right'), false, 'nothing there');
  const other = new WebSocketServer({ port: 0 }); // something else that answers nothing
  await new Promise((r) => other.on('listening', r));
  assert.equal(await isDashyRunning((other.address() as { port: number }).port, 'right', 100), false);
  other.clients.forEach((c) => c.terminate());
  await new Promise((r) => other.close(r));
});

test('Start Dashy.bat: CRLF, the bundled node, arguments passed on, and no pause for a quiet --startup', () => {
  const bat = readFileSync(fileURLToPath(new URL('../windows/Start Dashy.bat', import.meta.url)), 'utf8');
  assert.equal(bat.replace(/\r\n/g, '').includes('\n'), false, 'CRLF throughout');
  const lines = bat.split('\r\n');
  const node = lines.findIndex((l) => l.startsWith('"%~dp0node.exe" '));
  assert.ok(lines[node].endsWith(' src\\main.ts %*'));
  assert.equal(lines[node + 1], 'if /i "%~1"=="--startup" if "%errorlevel%"=="0" exit /b', 'right after node, so the code is its own');
  assert.ok(lines.indexOf('pause >nul') > node + 1, 'an error still waits to be read');
  assert.ok(lines.includes('cd /d "%~dp0agent"'));
});
