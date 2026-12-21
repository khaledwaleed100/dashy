import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconsScript, launchApp, parseIcons, parseStartApps, runPowerShell, scanScript, windowsAppSource } from '../src/windowsApps.ts';

test('parseStartApps handles one bare object, an array, empty output, and drops entries without a name or id', () => {
  assert.deepEqual(parseStartApps('{"Name":"Calculator","AppID":"Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"}'),
    [{ id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', name: 'Calculator' }]);
  assert.deepEqual(parseStartApps('WARNING: something\r\n[{"Name":"Notepad","AppID":"C:\\\\Windows\\\\notepad.exe"},{"Name":"","AppID":"x"},{"Name":"Ghost","AppID":""},{"Name":"NoId"},null,{"Name":"  Paint  ","AppID":"paint"}]\r\n'),
    [{ id: 'C:\\Windows\\notepad.exe', name: 'Notepad' }, { id: 'paint', name: 'Paint' }]);
  assert.deepEqual(parseStartApps(''), []);
  assert.deepEqual(parseStartApps('  \r\n'), []);
  assert.throws(() => parseStartApps('not json'), /list of programs/);
});

test('scan runs Get-StartApps in its own process with a 12 s timeout and parses the result', async () => {
  const calls: { script: string; timeoutMs: number }[] = [];
  const s = windowsAppSource({ run: async (script, timeoutMs) => { calls.push({ script, timeoutMs }); return '{"Name":"Spotify","AppID":"SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"}'; } });
  assert.deepEqual(await s.scan(), [{ id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', name: 'Spotify' }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].timeoutMs, 12_000);
  assert.match(calls[0].script, /Get-StartApps/);
  assert.match(calls[0].script, /ConvertTo-Json -Compress/);
  assert.match(calls[0].script, /OutputEncoding/, 'non-English program names survive');
  assert.equal(scanScript, calls[0].script);
  // a failed or timed-out scan is a plain sentence
  const bad = windowsAppSource({ run: async () => { throw new Error('spawn powershell.exe ENOENT C:\\temp'); } });
  await assert.rejects(bad.scan(), (e: Error) => e.message === "Couldn't read the list of programs on the laptop.");
});

test('icons script mentions ExtractAssociatedIcon and 64, and parses {id: dataUrl|null}; ids that are not file paths come back null', async () => {
  assert.match(iconsScript, /ExtractAssociatedIcon/);
  assert.match(iconsScript, /64, 64/);
  assert.match(iconsScript, /HighQualityBicubic/);
  assert.match(iconsScript, /Transparent/);
  assert.match(iconsScript, /IsPathRooted\(\$path\)[\s\S]*Test-Path -LiteralPath \$path -PathType Leaf/);
  assert.match(iconsScript, /finally \{/);
  assert.match(iconsScript, /\[Console\]::In\.ReadToEnd\(\)/, 'ids arrive on stdin');

  const png = 'data:image/png;base64,AAAA';
  const file = 'C:\\Program Files\\Tool & Co\\tool "x".exe', file2 = 'D:\\Games\\game.exe';
  const store = 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', guid = '{6D809377-6AF0-444B-8957-A3773F02200E}\\App\\app.exe', unc = '\\\\server\\share\\a.exe';
  const badGuid = '{6D809377-6AF0-444B-8957}\\App\\app.exe', bareGuid = '{6D809377-6AF0-444B-8957-A3773F02200E}';
  const calls: { script: string; timeoutMs: number; input?: string }[] = [];
  const s = windowsAppSource({ run: async (script, timeoutMs, input) => { calls.push({ script, timeoutMs, input }); return JSON.stringify({ [file]: png, [file2]: 'javascript:alert(1)' }); } });
  assert.deepEqual(await s.icons([store, file, guid, unc, file2, badGuid, bareGuid]), { [store]: null, [file]: png, [guid]: null, [unc]: null, [file2]: null, [badGuid]: null, [bareGuid]: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].script, iconsScript, 'ids never become part of the script text');
  assert.ok(!calls[0].script.includes('Tool & Co'));
  // stdin carries one base64 (UTF-8) id per line, only for drive-letter paths and well-formed {KNOWNFOLDERID}\\rest ids
  const sent = calls[0].input!.trim().split('\n').map((l) => Buffer.from(l, 'base64').toString('utf8'));
  assert.deepEqual(sent, [file, guid, file2]);

  // nothing that looks like a file: no PowerShell at all
  calls.length = 0;
  assert.deepEqual(await s.icons([store]), { [store]: null });
  assert.equal(calls.length, 0);

  assert.deepEqual(parseIcons('noise\r\n{"a":"data:image/png;base64,QQ==","b":null}', ['a', 'b', 'c']), { a: 'data:image/png;base64,QQ==', b: null, c: null });
  assert.throws(() => parseIcons('', ['a']), /icons/);
});

test('open passes shell:AppsFolder\\<id> as ONE argument to explorer.exe through spawn with no shell, for ids containing spaces, ampersands and quotes', async () => {
  const seen: { file: string; args: string[]; opts: any; unref: boolean; onError: boolean }[] = [];
  const fakeSpawn: any = (file: string, args: string[], opts: any) => {
    const rec = { file, args, opts, unref: false, onError: false }; seen.push(rec);
    return { unref: () => { rec.unref = true; }, on: (ev: string) => { if (ev === 'error') rec.onError = true; } };
  };
  for (const id of ['Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', 'C:\\Program Files\\Tool & Co\\tool "x".exe', 'a & calc.exe | del *; "x"']) {
    seen.length = 0;
    launchApp(id, fakeSpawn);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].file, 'explorer.exe');
    assert.deepEqual(seen[0].args, ['shell:AppsFolder\\' + id]);
    assert.equal(seen[0].opts.shell, false, 'no shell');
    assert.equal(seen[0].opts.detached, true);
    assert.equal(seen[0].opts.stdio, 'ignore');
    assert.equal(seen[0].unref, true, 'returns at once, never waits');
    assert.equal(seen[0].onError, true, 'a failed start is swallowed');
  }
  await new Promise((r) => setImmediate(r));

  // the source launches and returns at once; a launcher that throws becomes a plain sentence
  const launched: string[] = [];
  const s = windowsAppSource({ launch: (id) => { launched.push(id); } });
  await s.open('x!App');
  assert.deepEqual(launched, ['x!App']);
  const bad = windowsAppSource({ launch: () => { throw new Error('spawn EACCES'); } });
  await assert.rejects(bad.open('x'), (e: Error) => e.message === "Couldn't open that program.");
});

test('the list and icon scripts run in their own short-lived powershell.exe, never through the shared helper', async () => {
  const { WORKER_PS1 } = await import('../src/winScript.ts');
  assert.ok(!WORKER_PS1.includes('Get-StartApps') && !WORKER_PS1.includes('ExtractAssociatedIcon'));
  const seen: any[] = [];
  const fakeExec: any = (file: string, args: string[], opts: any, cb: Function) => {
    const rec: any = { file, args, opts, stdin: null }; seen.push(rec);
    setImmediate(() => cb(null, '{"ok":1}', ''));
    return { stdin: { on: () => {}, end: (d: string) => { rec.stdin = d; } } };
  };
  assert.equal(await runPowerShell(iconsScript, 12_000, 'QQ==\n', fakeExec), '{"ok":1}');
  assert.equal(seen[0].file, 'powershell.exe');
  assert.deepEqual(seen[0].args, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', iconsScript]);
  assert.equal(seen[0].opts.timeout, 12_000);
  assert.ok(!seen[0].opts.shell);
  assert.equal(seen[0].stdin, 'QQ==\n');
  const failing: any = (_f: string, _a: string[], _o: any, cb: Function) => { setImmediate(() => cb(new Error('timed out'), '', '')); return { stdin: { on: () => {}, end: () => {} } }; };
  await assert.rejects(runPowerShell(scanScript, 12_000, undefined, failing));
});

test('icons script resolves {KNOWNFOLDERID}\\rest through SHGetKnownFolderPath (freed with CoTaskMemFree), only for a well-formed GUID, and rejects ..', () => {
  assert.match(iconsScript, /DllImport\("shell32\.dll"\)\][^\n]*SHGetKnownFolderPath/);
  assert.match(iconsScript, /DllImport\("ole32\.dll"\)\][^\n]*CoTaskMemFree/);
  assert.match(iconsScript, /finally \{ if \(p != IntPtr\.Zero\) CoTaskMemFree\(p\); \}/, 'the returned string is always freed');
  // the GUID must be the full 8-4-4-4-12 hex form, followed by a backslash and something
  const re = /\[regex\]::Match\(\$id, '(.+?)'\)/.exec(iconsScript);
  assert.ok(re, 'a regex decides the {GUID}\\rest form');
  const m = new RegExp(re![1]) // .NET and JS agree on this pattern;
  assert.ok(m.test('{6D809377-6AF0-444B-8957-A3773F02200E}\\Notepad++\\notepad++.exe'));
  for (const bad of ['{6D809377-6AF0-444B-8957}\\a.exe', '{6D809377-6AF0-444B-8957-A3773F02200E}', '{6D809377-6AF0-444B-8957-A3773F02200EZ}\\a.exe', 'x{6D809377-6AF0-444B-8957-A3773F02200E}\\a.exe', 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'])
    assert.ok(!m.test(bad), bad);
  // after joining: no .. segment, rooted, not a network path, an existing file — then the same extraction as any path
  const fn = iconsScript.slice(iconsScript.indexOf('function Resolve-IconPath'), iconsScript.indexOf('foreach ($line'));
  assert.match(fn, /-split '\[\\\\\/\]'\) -contains '\.\.'\) \{ return \$null \}/);
  assert.ok(fn.indexOf("-contains '..'") > fn.indexOf('[KnownFolder]::Get'), '.. is checked on the joined path');
  assert.match(fn, /StartsWith\('\\\\'\)\) \{ return \$null \}/);
  assert.match(iconsScript, /\$path = Resolve-IconPath \$id/);
  assert.match(iconsScript, /ExtractAssociatedIcon\(\$path\)/);
});
