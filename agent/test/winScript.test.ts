import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORKER_PS1 } from '../src/winScript.ts';

// Windows PowerShell reads stdin / writes stdout in the OEM code page unless told otherwise,
// which turned Arabic into "????" and mojibake. Guard against losing these lines.
test('worker script forces UTF-8 on stdin and stdout, before reading any command', () => {
  const inIdx = WORKER_PS1.indexOf('[Console]::InputEncoding');
  const outIdx = WORKER_PS1.indexOf('[Console]::OutputEncoding');
  const loopIdx = WORKER_PS1.indexOf('ReadLine()');
  assert.ok(inIdx > -1 && outIdx > -1, 'sets both encodings');
  assert.ok(inIdx < loopIdx && outIdx < loopIdx, 'before the read loop');
  assert.match(WORKER_PS1, /UTF8Encoding\s*\(?\$false\)?/, 'UTF-8 without a BOM');
});

test('worker script knows sleep, shutdown and cancel; boost runs in its own process so it cannot block the shared helper', () => {
  for (const op of ["'sleep'", "'shutdown'", "'cancelShutdown'"]) assert.ok(WORKER_PS1.includes(op), op);
  assert.ok(!WORKER_PS1.includes("'boost'"));
});

const block = (op: string) => {
  const start = WORKER_PS1.indexOf(`'${op}'`, WORKER_PS1.indexOf('switch ($r.op)'));
  const next = WORKER_PS1.slice(start + 1).search(/\n      '[A-Za-z]+'\s/);
  return WORKER_PS1.slice(start, next < 0 ? undefined : start + 1 + next);
};

test('worker script: clipGet saves files and never returns image bytes', () => {
  const b = block('clipGet');
  assert.ok(WORKER_PS1.includes("'dashy-clips'"));
  assert.match(b, /Join-Path \$env:TEMP 'dashy-clips'|Get-ClipDir/);
  assert.match(b, /\.Save\(.*Png/);
  assert.match(b, /kind = 'image'; file = /);
  assert.ok(b.includes('preview'));
  assert.ok(!b.includes('ToBase64String'));
  assert.ok(b.includes('Test-ClipPrivate'));
  assert.match(WORKER_PS1, /image\/jpeg/);
});

test('worker script knows clipSetImageFile, clipPreview and clipJpeg; preview long side is 1024, previews 85 and copies 92', () => {
  for (const op of ['clipSetImageFile', 'clipPreview', 'clipJpeg']) assert.ok(WORKER_PS1.includes(`'${op}'`), op);
  assert.ok(!WORKER_PS1.includes("'clipSetImage'"), 'the base64 op is gone');
  assert.ok(!block('clipSetImageFile').includes('FromBase64String'));
  assert.match(block('clipPreview'), /1024/);
  assert.match(block('clipPreview'), /85/);
  assert.match(block('clipJpeg'), /92/);
  assert.match(WORKER_PS1, /EncoderParameter/);
  assert.match(WORKER_PS1, /HighQualityBicubic/);
  for (const op of ['clipGet', 'clipPreview', 'clipJpeg', 'clipSetImageFile']) assert.ok(!block(op).includes('ToBase64String'), op);
});

test('worker script: picture ops only accept files inside the clipboard folder; a failed preview removes the PNG', () => {
  assert.match(WORKER_PS1, /function Assert-InClipDir[\s\S]*GetFullPath[\s\S]*StartsWith\([^)]*OrdinalIgnoreCase/);
  for (const op of ['clipSetImageFile', 'clipPreview', 'clipJpeg']) assert.match(block(op), /Assert-InClipDir \$r\.file/, op);
  assert.match(block('clipGet'), /catch \{ Remove-Item -LiteralPath \$png/);
});

test('worker script has a focus op that restores a minimised window, taps Alt and calls SetForegroundWindow, and returns true/false', () => {
  const b = block('focus');
  assert.ok(b.startsWith("'focus'"), 'op exists');
  assert.match(WORKER_PS1, /DllImport\("user32\.dll"\)\][^\n]*SetForegroundWindow/);
  assert.match(WORKER_PS1, /DllImport\("user32\.dll"\)\][^\n]*IsIconic/);
  assert.match(WORKER_PS1, /DllImport\("user32\.dll"\)\][^\n]*ShowWindowAsync/);
  // only the pids it was given, as whole numbers
  assert.match(b, /foreach \(\$p in @\(\$r\.pids\)\)/);
  assert.match(b, /Get-Process -Id \(\[int\]\$p\)/);
  assert.match(b, /MainWindowHandle -ne \[IntPtr\]::Zero/);
  // restore if minimised (SW_RESTORE = 9), tap Alt (0x12), then raise
  const iconic = b.indexOf('IsIconic'), alt = b.indexOf('[Keys]::Tap(0x12)'), fg = b.indexOf('SetForegroundWindow');
  assert.ok(iconic > -1 && alt > iconic && fg > alt, 'restore, then Alt, then SetForegroundWindow');
  assert.match(b, /ShowWindowAsync\(\$h, 9\)/);
  // never throws out of the loop: starts false, any failure stays false
  assert.match(b, /\$data = \$false/);
  assert.match(b, /try \{[\s\S]*\} catch \{ \$data = \$false \}/);
  assert.match(b, /\$data = \[bool\]\[Win\]::SetForegroundWindow\(\$h\)/);
});

test('worker script has the Core Audio session interfaces, the mixer ops, and leaves Vol and the master ops alone', () => {
  for (const g of ['77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F', 'E2F5BB11-0570-40CA-ACDD-3AA01277DEE8', 'F4B1A599-7266-4319-A8CA-E70ACB11E8CD', 'BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D', '87CE5498-68D6-44E5-9215-6DA47EF883D8']) assert.ok(WORKER_PS1.includes(g), g);
  for (const op of ["'mixerList'", "'mixerSet'", "'mixerMute'"]) assert.ok(WORKER_PS1.includes(op), op);
  assert.ok(WORKER_PS1.includes('IsSystemSoundsSession'));
  assert.ok(WORKER_PS1.includes('public static class Vol {') && WORKER_PS1.includes('GetMasterVolumeLevelScalar(out l)'));
  assert.ok(WORKER_PS1.includes("'volume'     { [Vol]::Set([float]($r.level / 100.0)) }"));
  assert.ok(WORKER_PS1.includes("'mute'       { $m = -not [Vol]::GetMute(); [Vol]::SetMute($m); $data = $m }"));
});

test('mixer ops: a program with many sessions is handled as one (all muted -> unmute, else mute all; set reaches every session)', () => {
  assert.match(block('mixerMute'), /\[Mix\]::Mute\(/);
  assert.match(block('mixerSet'), /\[Mix\]::Set\(/);
  assert.match(block('mixerList'), /catch \{ \$data = \$null \}/);
  const cs = WORKER_PS1.slice(WORKER_PS1.indexOf('public static class Mix'));
  assert.match(cs, /allMuted/);
  assert.match(cs, /Math\.Max/);
  // List: one row per program, muted only when every session is muted, active when any is playing
  assert.match(cs, /foreach \(var s in All\(true\)\)/);
  assert.match(cs, /allMuted\[s\.Key\] = allMuted\[s\.Key\] && m/);
  assert.match(cs, /a\.Active = a\.Active \|\| s\.State == 1/);
  // Set reaches every session of the program; Mute reads all, then writes the same state to all
  assert.match(cs, /foreach \(var s in All\(false\)\) \{ if \(s\.Key == key && s\.Svc\.SetMasterVolume\(level, ref g\) >= 0\) found = true; \}/);
  assert.match(cs, /bool now = !allMuted/);
  assert.match(cs, /foreach \(var s in mine\) \{ if \(s\.Svc\.SetMute\(now, ref g\) >= 0\) changed = true; \}/);
});

test('mixer C#: display names only for List, Process objects disposed, HRESULTs checked, systematic failure throws', () => {
  const cs = WORKER_PS1.slice(WORKER_PS1.indexOf('public static class Mix'), WORKER_PS1.indexOf('public static class Keys'));
  assert.match(cs, /All\(bool display\)/);
  assert.match(cs, /if \(display\) \{\s*try \{ string d = p\.MainModule\.FileVersionInfo/);
  assert.equal((cs.match(/FileVersionInfo/g) ?? []).length, 1);
  assert.match(cs, /finally \{ if \(p != null\) p\.Dispose\(\); \}/);
  assert.match(cs, /GetProcessId\(out pid\) < 0/);
  assert.ok(!/GetProcessId\(out pid\) != 0/.test(cs), 'success codes such as 0x0889000D are not failures');
  assert.match(cs, /GetState\(out st\) < 0 \|\| st == 2/);
  assert.match(cs, /GetMasterVolume\(out v\) < 0 \|\| s\.Svc\.GetMute\(out m\) < 0/);
  assert.match(cs, /GetMute\(out m\) < 0\) continue/);
  assert.match(cs, /int threw = 0/);
  assert.match(cs, /catch \{ threw\+\+; \}/);
  assert.match(cs, /if \(n > 0 && threw == n\) throw/);
  assert.match(cs, /if \(!changed\) return null/);
  assert.match(WORKER_PS1, /Mix\]::List\(\)/);
  assert.match(block('mixerList'), /catch \{ \$data = \$null \}/);
});

test('C# block stays compilable under Windows PowerShell 5.1: no dollar signs or backticks inside, terminator at column 0', () => {
  const start = WORKER_PS1.indexOf('Add-Type -TypeDefinition @"');
  const end = WORKER_PS1.indexOf('\n"@', start);
  assert.ok(start > -1 && end > start);
  const cs = WORKER_PS1.slice(start + 'Add-Type -TypeDefinition @"'.length, end);
  assert.ok(!cs.includes('$') && !cs.includes('`'));
});

test('worker script: keep awake and power mode ops use the execution state and overlay APIs on the main thread', () => {
  assert.ok(WORKER_PS1.includes('SetThreadExecutionState'));
  assert.ok(WORKER_PS1.includes('PowerGetEffectiveOverlayScheme') && WORKER_PS1.includes('PowerSetActiveOverlayScheme'));
  assert.ok(WORKER_PS1.includes('powrprof.dll'));
  for (const g of ['961cc777-2547-4f9d-8174-7d86181b8a7a', '00000000-0000-0000-0000-000000000000', 'ded574b5-45a0-4f42-8737-46345c09c238']) assert.ok(WORKER_PS1.toLowerCase().includes(g), g);
  for (const op of ["'awake'", "'awakeGet'", "'powerMode'", "'powerModeSet'"]) assert.ok(WORKER_PS1.includes(op), op);
  assert.ok(WORKER_PS1.includes('ES_CONTINUOUS = 0x80000000, ES_SYSTEM_REQUIRED = 0x1, ES_DISPLAY_REQUIRED = 0x2'));
  assert.ok(WORKER_PS1.includes('f |= ES_SYSTEM_REQUIRED') && WORKER_PS1.includes('f |= ES_DISPLAY_REQUIRED'));
  assert.ok(!/SetThreadExecutionState\(f\) == 0/.test(WORKER_PS1), 'a 0 return is not a failure');
  assert.match(block('awake'), /\$script:awakeOn = /);
  assert.match(block('awake'), /\[Pwr\]::Hold\(/);
  assert.match(block('powerMode'), /catch \{ \$data = \$null \}/);
  assert.match(block('powerModeSet'), /\$data\.mode = \$null/);
  // awake, awakeGet and powerModeSet all answer { holding, screen, mode } so the agent needs one call
  for (const op of ['awake', 'awakeGet', 'powerModeSet']) assert.match(block(op), /Get-PowerInfo/, op);
  assert.match(WORKER_PS1, /function Get-PowerInfo \{ return @\{ holding = \$script:awakeOn; screen = \$script:awakeScreen; mode = \(Get-PowerMode\) \} \}/);
  // never in a background job or runspace
  const awake = block('awake') + block('awakeGet');
  assert.ok(!/Start-Job|Runspace|Start-ThreadJob/.test(awake));
  assert.ok(WORKER_PS1.includes('public static class Vol {'));
});

test('clipPeek: in memory only, private items never read, limits', () => {
  const b = block('clipPeek');
  assert.ok(b.startsWith("'clipPeek'"));
  assert.match(b, /if \(-not \(Test-ClipPrivate\)\)/);
  assert.match(block('clipGet'), /if \(-not \(Test-ClipPrivate\)\)/);
  assert.match(b, /ContainsFileDropList/);
  assert.match(b, /MemoryStream/);
  assert.match(b, /6291456/);
  assert.match(b, /100000/);
  assert.match(b, /data:image\/jpeg;base64,/);
  assert.doesNotMatch(b, /Get-ClipDir|Join-Path|\$env:|Set-Content|Out-File|WriteAll/);
});

test('Test-ClipPrivate: both marks Windows apps use', () => {
  const f = WORKER_PS1.slice(WORKER_PS1.indexOf('function Test-ClipPrivate'), WORKER_PS1.indexOf('while ($null -ne'));
  assert.match(f, /ExcludeClipboardContentFromMonitorProcessing/);
  assert.match(f, /CanIncludeInClipboardHistory/);
  assert.match(f, /ToInt32\(\$b, 0\) -eq 0/);
});
