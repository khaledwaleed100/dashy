import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN_PS1 } from '../src/screenScript.ts';

const open = SCREEN_PS1.indexOf('@"\n'), close = SCREEN_PS1.indexOf('\n"@');
const cs = SCREEN_PS1.slice(open + 3, close);

test('screen script: has one C# block, closed by "@ at column 0, and nothing in it expands in PowerShell', () => {
  assert.ok(open > -1 && close > open);
  assert.equal(SCREEN_PS1.split('@"\n').length, 2, 'exactly one expandable here-string');
  assert.equal(SCREEN_PS1.split('\n"@').length, 2);
  assert.ok(!cs.includes('$') && !cs.includes('`'), 'no dollar signs or backticks inside the C#');
  assert.ok(!/^\s+"@/m.test(SCREEN_PS1), 'no indented "@');
  assert.ok(!cs.includes('"@'));
});

test('screen script: CopyFromScreen gets ONE CopyPixelOperation value (a combined value throws InvalidEnumArgumentException)', () => {
  const call = cs.match(/CopyFromScreen\([^;]*\);/)![0];
  assert.match(call, /, CopyPixelOperation\.SourceCopy\);$/);
  assert.ok(!/CopyPixelOperation\.\w+\s*[|+&^]/.test(SCREEN_PS1), 'no combined CopyPixelOperation values anywhere');
  assert.ok(!/CaptureBlt/.test(SCREEN_PS1));
  assert.equal((cs.match(/CopyFromScreen\(/g) ?? []).length, 1);
});

test('screen script: scaling wraps edge pixels (ImageAttributes, TileFlipXY) and disposes the attributes', () => {
  assert.match(cs, /using \(ImageAttributes ia = new ImageAttributes\(\)\)/);
  assert.match(cs, /ia\.SetWrapMode\(WrapMode\.TileFlipXY\)/);
  assert.match(cs, /DrawImage\(full, new Rectangle\(0, 0, tw, th\), 0, 0, w, h, GraphicsUnit\.Pixel, ia\)/);
});

test('screen script: failures carry a stage word and the exception TYPE name, never the message', () => {
  for (const stage of ['compile', 'list', 'noscreen', 'capture', 'encode']) assert.ok(SCREEN_PS1.includes(`'${stage}'`) || SCREEN_PS1.includes(`"${stage}"`), stage);
  assert.ok(!/Exception\.GetType\(\)/.test(SCREEN_PS1), 'the wrapper type MethodInvocationException would hide the real one');
  assert.match(SCREEN_PS1, /\$type = \[string\]\$_\.Exception\.GetBaseException\(\)\.GetType\(\)\.Name -replace '\[\^A-Za-z0-9\]', ''/);
  assert.match(SCREEN_PS1, /"stage":"' \+ \$stage \+ '","type":"' \+ \$type \+ '"\}/);
  assert.match(SCREEN_PS1, /catch \{ \$stage = \[ScreenCap\]::Stage; throw \}/, 'capture vs encode comes from the C#');
  assert.ok(cs.indexOf('Stage = "encode"') > cs.indexOf('CopyFromScreen'), 'encode stage is set only after the grab');
  assert.ok(cs.indexOf('Stage = "encode"') < cs.indexOf('return Encode(full'));
  assert.ok(!/Exception\.Message|\$_\.ToString|\$Error\b|\$_\.Message/.test(SCREEN_PS1));
});

test('screen script: an omitted screenId means the primary screen, a missing one is stage noscreen before any capture', () => {
  assert.match(SCREEN_PS1, /if \(\$null -eq \$req\.screenId\)/);
  assert.match(SCREEN_PS1, /\$all\[\$i\]\.Primary/);
  assert.ok(SCREEN_PS1.indexOf("$stage = 'noscreen'") < SCREEN_PS1.indexOf("throw 'no such screen'"));
  assert.ok(SCREEN_PS1.indexOf("throw 'no such screen'") < SCREEN_PS1.lastIndexOf("$stage = 'capture'"));
});

test('screen script: the calls the capture needs', () => {
  for (const s of ['CopyFromScreen', 'SetProcessDPIAware', 'SetProcessDpiAwarenessContext', 'image/jpeg', 'AllScreens', 'HighQualityBicubic', 'ImageCodecInfo', 'Encoder.Quality']) assert.ok(SCREEN_PS1.includes(s), s);
});

test('screen script: DPI awareness is set before any screen API is touched, per-monitor v2 first with the older call as the fallback', () => {
  const enable = SCREEN_PS1.indexOf('[DpiAware]::Enable()');
  assert.ok(enable > close, 'called after the C# is compiled');
  for (const use of ['[System.Windows.Forms.Screen]::AllScreens', '[ScreenCap]::Capture', 'Add-Type -AssemblyName System.Windows.Forms']) {
    assert.ok(SCREEN_PS1.indexOf(use) > enable, `${use} comes after Enable()`);
  }
  assert.ok(cs.indexOf('SetProcessDpiAwarenessContext(new IntPtr(-4))') < cs.indexOf('try { SetProcessDPIAware(); }'), 'v2 first, then the fallback');
  // P/Invoke signatures: BOOL result, one handle-sized argument for the context call, none for the older one
  assert.match(cs, /\[DllImport\("user32\.dll", SetLastError = true\)\] static extern bool SetProcessDpiAwarenessContext\(IntPtr value\);/);
  assert.match(cs, /\[DllImport\("user32\.dll"\)\] static extern bool SetProcessDPIAware\(\);/);
  assert.equal((cs.match(/EntryPointNotFoundException/g) ?? []).length, 2, 'older Windows lacks the newer entry point');
  assert.ok(!SCREEN_PS1.slice(0, enable).includes('Screen]::'), 'no Screen API before it');
});

test('screen script: Bitmap and Graphics are always disposed', () => {
  assert.equal((cs.match(/new Bitmap\(/g) ?? []).length, (cs.match(/using \(Bitmap /g) ?? []).length, 'every Bitmap is in a using');
  assert.equal((cs.match(/Graphics\.FromImage/g) ?? []).length, (cs.match(/using \(Graphics /g) ?? []).length, 'every Graphics is in a using');
  assert.match(cs, /using \(MemoryStream /);
  assert.match(cs, /using \(EncoderParameters /);
});

test('screen script: never upscales, and caps the encoded picture at 6 MB by re-encoding at lower quality', () => {
  assert.match(cs, /if \(longSide > maxSide\)/, 'only shrinks');
  assert.ok(!/longSide < maxSide/.test(cs));
  assert.match(cs, /const int MaxBytes = 6000000;/);
  assert.match(cs, /if \(bytes\.Length <= MaxBytes\)/);
  assert.match(cs, /q = Math\.Max\(10, q - 15\);/);
  assert.match(cs, /if \(q <= 10\) throw/, 'the loop always ends');
  // the base64 of the cap (plus the JSON around it) stays under what the agent accepts from the process (8 MiB)
  assert.ok(Math.ceil(6_000_000 / 3) * 4 + 200 < 8 * 1024 * 1024);
});

test('screen script: arguments come from stdin only, and the script text takes none', () => {
  assert.match(SCREEN_PS1, /while \(\$null -ne \(\$raw = \[Console\]::In\.ReadLine\(\)\)\)/);
  assert.match(SCREEN_PS1, /FromBase64String\(\$raw\.Trim\(\)\)/);
  for (const bad of ['$args', '$env:', 'param(', '$MyInvocation', 'Read-Host', '$input']) assert.ok(!SCREEN_PS1.includes(bad), bad);
  for (const key of ['op', 'screenId', 'maxSide', 'quality', 'follow', 'near']) assert.ok(SCREEN_PS1.includes(`$req.${key}`), key);
  assert.ok(!SCREEN_PS1.includes('$req.screen '), 'the argument is screenId');
});

test('screen script: writes one UTF-8 line without a BOM, a fixed error word, and ends when it cannot compile', () => {
  assert.match(SCREEN_PS1, /New-Object System\.Text\.UTF8Encoding \$false/);
  assert.match(SCREEN_PS1, /OpenStandardOutput\(\)/);
  assert.equal((SCREEN_PS1.match(/\$stdout\.Write\(/g) ?? []).length, 1, 'one writer');
  assert.equal((SCREEN_PS1.match(/Write-Line [(']/g) ?? []).length, 4, 'list, peek, the two failures and nothing else');
  for (const bad of ['Write-Host', 'Write-Output', 'Write-Warning', 'Write-Verbose', '[Console]::Out', '[Console]::WriteLine', 'Out-Host']) assert.ok(!SCREEN_PS1.includes(bad), bad);
  assert.match(SCREEN_PS1, /"stage":"compile","type":"-"\}'\n\s*exit 1/);
  assert.match(SCREEN_PS1, /\{"ok":true,"jpeg":"data:image\/jpeg;base64,/);
});

test('screen script: no unused C# members (every declared member is referenced somewhere)', () => {
  const declared = [...cs.matchAll(/(?:static|const)\s+(?:extern\s+)?[\w.<>\[\]]+\s+(\w+)\s*[(=;]/g)].map((m) => m[1]);
  assert.ok(declared.length >= 6, declared.join(','));
  for (const name of declared) {
    const uses = (SCREEN_PS1.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length;
    assert.ok(uses >= 2, `${name} is declared but never used`);
  }
  for (const f of ['Data', 'W', 'H', 'X', 'Y']) assert.ok(SCREEN_PS1.includes(`$shot.${f}`), `Shot.${f} is read`);
});

test('screen script: C# stays within C# 5 (no interpolation, null-conditional, expression bodies, out var, nameof)', () => {
  for (const re of [/\?\./, /=>/, /nameof\(/, /\bout var\b/, /\$"/, /\bis \w+ \w+\)/, /\bvar \(/]) assert.ok(!re.test(cs), String(re));
});

test('screen script: the list op reports id, name, w, h and primary for every screen', () => {
  assert.match(SCREEN_PS1, /@\{ id = \$i; name = \('Screen ' \+ \(\$i \+ 1\)\); w = \[int\]\$b\.Width; h = \[int\]\$b\.Height; primary = \[bool\]\$all\[\$i\]\.Primary \}/);
  assert.match(SCREEN_PS1, /ConvertTo-Json -Compress/);
});
