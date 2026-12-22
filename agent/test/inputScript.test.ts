import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INPUT_PS1 } from '../src/inputScript.ts';
import { WORKER_PS1 } from '../src/winScript.ts';
import { KEYS } from '../src/protocol.ts';

const cs = (): string => {
  const a = INPUT_PS1.indexOf('@"\n'), b = INPUT_PS1.indexOf('\n"@');
  assert.ok(a > -1 && b > a, 'has a C# block');
  return INPUT_PS1.slice(a + 3, b);
};

test('input script: SendInput with Unicode typing and wheel flags', () => {
  for (const s of ['SendInput', 'KEYEVENTF_UNICODE', 'MOUSEEVENTF_WHEEL', 'MOUSEEVENTF_HWHEEL', 'MOUSEEVENTF_MOVE']) assert.ok(INPUT_PS1.includes(s), s);
  assert.match(INPUT_PS1, /InputEncoding[\s\S]*OutputEncoding[\s\S]*ReadLine\(\)/);
});

test('input script: a virtual-key code for every allow-listed key id', () => {
  for (const k of KEYS) assert.match(INPUT_PS1, new RegExp(`'${k}' = 0x[0-9A-F]{2}[ ;\\n]`), k);
  assert.match(INPUT_PS1, /'Enter' = 0x0D/);
  assert.match(INPUT_PS1, /'F12' = 0x7B/);
  assert.match(INPUT_PS1, /'Esc' = 0x1B/);
  for (const m of ['ctrl', 'alt', 'shift', 'win']) assert.match(INPUT_PS1, new RegExp(`'${m}' = 0x`));
});

test('input script: ops, and which of them reply', () => {
  for (const op of ['btn', 'key', 'text', 'release']) assert.ok(INPUT_PS1.includes(`'${op}'`), op);
  for (const op of ['btn']) {
    const line = INPUT_PS1.split('\n').find((l) => l.trimStart().startsWith(`'${op}'`))!;
    assert.ok(!line.includes('$reply = $true'), `${op} writes no reply`);
  }
  for (const op of ['key', 'text', 'release']) {
    const i = INPUT_PS1.indexOf(`'${op}'`, INPUT_PS1.indexOf('switch ($r.op)'));
    assert.ok(INPUT_PS1.slice(i, i + 200).includes('$reply = $true'), `${op} replies`);
  }
  assert.match(INPUT_PS1, /ok = \$false; error/);
});

test('input script: release lets go of every modifier and both mouse buttons', () => {
  const rel = cs().slice(cs().indexOf('public static void ReleaseAll'));
  for (const vk of ['0xA0', '0xA1', '0xA2', '0xA3', '0xA4', '0xA5', '0x5B', '0x5C']) assert.ok(rel.includes(vk), vk);
  assert.match(rel, /GetAsyncKeyState\(0x01\) & 0x8000\) != 0\) Send\([^;]*MOUSEEVENTF_LEFTUP/, 'left up only when the left button is down');
  assert.match(rel, /GetAsyncKeyState\(0x02\) & 0x8000\) != 0\) Send\([^;]*MOUSEEVENTF_RIGHTUP/, 'right up only when the right button is down (a lone right-up opens a context menu)');
  assert.ok(rel.includes('MOUSEEVENTF_LEFTUP') && rel.includes('MOUSEEVENTF_RIGHTUP'));
});

test('input script: typed text skips NUL, control characters and lone surrogates; newlines become one Enter', () => {
  const t = cs().slice(cs().indexOf('public static void TypeText'), cs().indexOf('public static void ReleaseAll'));
  for (const s of ["'\\r'", "'\\n'", "'\\t'", 'IsHighSurrogate', 'IsLowSurrogate', "c < ' '", 'i++']) assert.ok(t.includes(s), s);
});

test('input script C#: no dollar sign or backtick, quote-at at column 0, braces balance, nothing unused', () => {
  const body = cs();
  assert.ok(!body.includes('$'), 'no $ in the C#');
  assert.ok(!body.includes('`'), 'no backtick in the C#');
  assert.equal([...INPUT_PS1.matchAll(/^"@/gm)].length, 1, '"@ at column 0, exactly once');
  assert.equal([...INPUT_PS1.matchAll(/^Add-Type -TypeDefinition @"$/gm)].length, 1, '@" ends its line');
  for (const [o, c] of [['{', '}'], ['(', ')'], ['[', ']']]) assert.equal(body.split(o).length, body.split(c).length, `${o}${c} balance`);
  const usings = [...body.matchAll(/^using ([\w.]+);/gm)].map((m) => m[1]);
  assert.deepEqual(usings.sort(), ['System', 'System.Runtime.InteropServices']);
  assert.ok(body.includes('Marshal.SizeOf') && body.includes('StructLayout'), 'InteropServices is used');
  // every const and struct field is used somewhere beyond its own declaration
  for (const [, name] of body.matchAll(/((?:KEYEVENTF|MOUSEEVENTF|INPUT)_\w+) =/g)) assert.ok(body.split(name).length > 2, `${name} is used`);
  assert.ok(body.includes('FieldOffset(0)') && body.includes('LayoutKind.Explicit'), 'union for the INPUT structure');
  assert.ok(body.includes('public UIntPtr dwExtraInfo'), 'pointer-sized field gives the 40-byte INPUT on 64-bit');
});

test('input script is separate from the existing helper and does not touch it', () => {
  assert.ok(!WORKER_PS1.includes('SendInput') && !WORKER_PS1.includes('class Inp'));
  assert.ok(!INPUT_PS1.includes('class Vol') && !INPUT_PS1.includes('class Keys'));
});

test('input script: exact virtual-key codes for the navigation keys', () => {
  const want: Record<string, string> = { Left: '25', Up: '26', Right: '27', Down: '28', PageUp: '21', PageDown: '22', End: '23', Home: '24', F5: '74', Delete: '2E', Backspace: '08', Space: '20', Tab: '09', a: '41', z: '5A', '0': '30', '9': '39', F1: '70' };
  for (const [k, v] of Object.entries(want)) assert.match(INPUT_PS1, new RegExp(`'${k}' = 0x${v}[ ;\\n]`), `${k} = 0x${v}`);
});

test('input script: typed text fails loudly when SendInput reports nothing sent; the loop end releases everything', () => {
  assert.match(cs(), /static void TypeUnit\(char c\) \{ if \(!UnicodeUnit\(c\)\) throw/);
  const t = cs().slice(cs().indexOf('public static void TypeText'), cs().indexOf('public static void ReleaseAll'));
  assert.ok(!/UnicodeUnit\(/.test(t), 'TypeText only goes through the throwing TypeUnit');
  assert.match(INPUT_PS1, /^}\n# stdin closed[^\n]*\ntry \{ \[Inp\]::ReleaseAll\(\) \} catch \{ \}$/m);
});

test('input script: the plain move and scroll lines are taken in C# before the JSON parsing, and answer nothing', () => {
  const loop = INPUT_PS1.slice(INPUT_PS1.indexOf('while ($null -ne ($line'));
  const fast = loop.indexOf('if ([Inp]::Line($line)) { continue }');
  assert.ok(fast > -1 && fast < loop.indexOf('ConvertFrom-Json'), 'handled first');
  assert.ok(fast > loop.indexOf('try {'), 'inside the try: nothing it could throw ends the loop');
  assert.ok(!loop.slice(0, fast).includes('WriteLine') && !loop.slice(0, fast).includes('$reply = $true'), 'no reply');
  assert.ok(!/'move'|'scroll'/.test(INPUT_PS1), 'one way in for movement');
});

test('input script C#: Line takes only m/s lines, ignores malformed and overflowing numbers and never throws', () => {
  const at = cs().indexOf('public static bool Line(string s)');
  assert.ok(at > -1);
  const l = cs().slice(at, cs().indexOf('\n  }', at));
  assert.match(l, /s\.Length == 0 \|\| \(s\[0\] != 'm' && s\[0\] != 's'\)\) return false;/, 'JSON goes on to the JSON parser');
  assert.match(l, /p\.Length != 3 \|\| p\[0\]\.Length != 1/);
  assert.equal(l.split('int.TryParse(').length, 3, 'TryParse: an overflow or a bad number is false, not an exception');
  assert.match(l, /AllowLeadingSign[\s\S]*InvariantCulture/);
  assert.ok(!/int\.Parse|Convert\.|throw/.test(l));
  assert.match(l, /try \{[^}]*Move\(dx, dy\)[^}]*Scroll\(dx, dy\)[^}]*\}\s*catch \(InvalidOperationException\) \{ \}/, 'a blocked move is ignored');
});
