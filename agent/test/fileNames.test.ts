import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeName, uniqueName, isInside } from '../src/fileNames.ts';

const SNOWMAN = '\u2603';

test('sanitizeName: table of names', () => {
  const rows: Array<[unknown, string | null]> = [
    ['photo.jpg', 'photo.jpg'],
    ['..\\..\\evil.exe', 'evil.exe'],
    ['..\\..\\x', 'x'],
    ['../../x', 'x'],
    ['C:\\Windows\\x.dll', 'x.dll'],
    ['C:\\x', 'x'],
    ['\\\\server\\share\\x', 'x'],
    ['/etc/passwd', 'passwd'],
    ['a<b>c:d|e?.txt', 'a_b_c_d_e_.txt'],
    ['q"r*s.txt', 'q_r_s.txt'],
    ['a:b.txt', 'a_b.txt'],
    ['file.txt:Zone.Identifier', 'file.txt_Zone.Identifier'],
    ['a\u0000b\u0001c\u001fd\u007fe', 'a_b_c_d_e'],
    ['name. ', 'name'],
    ['file.', 'file'],
    ['file ', 'file'],
    ['file. . .', 'file'],
    ['', 'file'],
    ['   ', 'file'],
    ['.', '_'],
    ['..', '_'],
    ['...', 'file'],
    ['. .', 'file'],
    ['dir/', 'file'],
    ['dir\\', 'file'],
    ['CON', '_CON'],
    ['con', '_con'],
    ['con.txt', '_con.txt'],
    ['CON.tar.gz', '_CON.tar.gz'],
    ['con .txt', '_con .txt'],
    ['Lpt1.log', '_Lpt1.log'],
    ['COM9', '_COM9'],
    ['nul', '_nul'],
    ['PRN', '_PRN'],
    ['aux.x', '_aux.x'],
    ['COM10.txt', 'COM10.txt'],
    ['COM0', 'COM0'],
    ['console.txt', 'console.txt'],
    ['mycon', 'mycon'],
    ['COM\u00b9', '_COM\u00b9'],
    ['CONIN$', '_CONIN$'],
    ['conout$.txt', '_conout$.txt'],
    ['CLOCK$', '_CLOCK$'],
    ['CONIN$x', 'CONIN$x'],
    ['.bashrc', '.bashrc'],
    ['~1', '~1'],
    ['PROGRA~1', 'PROGRA~1'],
    ['\u0645\u0644\u0641 \u0639\u0631\u0628\u064a.txt', '\u0645\u0644\u0641 \u0639\u0631\u0628\u064a.txt'],
    ['\u{1F600}smile\u{1F680}.png', '\u{1F600}smile\u{1F680}.png'],
    [`a${SNOWMAN}b`, `a${SNOWMAN}b`],
    [undefined, null],
    [null, null],
    [12, null],
    [{}, null],
    [['a.txt'], null],
    [true, null],
    [Symbol.iterator, null],
  ];
  for (const [input, want] of rows) {
    assert.equal(sanitizeName(input), want, `input ${JSON.stringify(String(input))}`);
  }
});

test('sanitizeName: bidi overrides and lookalike separators are replaced', () => {
  assert.equal(sanitizeName('photo\u202Efdp.exe'), 'photo_fdp.exe');
  assert.equal(sanitizeName('a\u2066b\u2069c'), 'a_b_c');
  assert.equal(sanitizeName('a\u200Fb\u061Cc'), 'a_b_c');
  // fullwidth and division-slash lookalikes never act as separators, so they become '_'
  assert.equal(sanitizeName('a\uFF0Fb\uFF3Cc'), 'a_b_c');
  assert.equal(sanitizeName('a\u2215b\u2216c'), 'a_b_c');
  assert.equal(sanitizeName('a\uFF1Ab'), 'a_b');
  assert.equal(sanitizeName('\uFF0E\uFF0E\uFF0Fx'), '\uFF0E\uFF0E_x');
});

test('sanitizeName: lone surrogates become underscores, pairs survive', () => {
  assert.equal(sanitizeName('a\uD800b'), 'a_b');
  assert.equal(sanitizeName('a\uDC00b'), 'a_b');
  assert.equal(sanitizeName('a\uD83D'), 'a_');
  assert.equal(sanitizeName('\uDE00\uD83Dx'), '__x');
  assert.equal(sanitizeName('\uD83D\uDE00'), '\u{1F600}');
});

test('sanitizeName: output is never a path, never reserved, never ends in dot/space', () => {
  const nasty = [
    '..\\..\\x', 'C:\\x', '\\\\server\\share\\x', '/etc/passwd', 'a:b', 'con', 'CON.txt',
    ' . ', '..', 'a\u0000', 'x/..', 'x\\..', '..\\', 'a/./b/../c', '\\\\?\\C:\\x', '//?/C:/x',
    'x'.repeat(400), '.'.repeat(300), ' '.repeat(300), 'a.'.repeat(100),
  ];
  for (const raw of nasty) {
    const out = sanitizeName(raw);
    assert.notEqual(out, null, raw);
    const s = out as string;
    assert.ok(s.length > 0 && s.length <= 150, `length ${s.length} for ${raw.slice(0, 20)}`);
    assert.ok(!/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(s), `bad char in ${s}`);
    assert.ok(!/[. ]$/.test(s), `trailing dot/space in ${JSON.stringify(s)}`);
    assert.ok(s !== '.' && s !== '..');
    assert.ok(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s), `reserved ${s}`);
  }
});

test('sanitizeName: 400 character names are cut to 150 keeping the extension', () => {
  const out = sanitizeName(`${'a'.repeat(400)}.jpeg`) as string;
  assert.equal(out.length, 150);
  assert.ok(out.endsWith('.jpeg'));
  assert.equal(out, `${'a'.repeat(145)}.jpeg`);
  // no extension: plain cut
  assert.equal(sanitizeName('b'.repeat(400)), 'b'.repeat(150));
  // exactly 150 is untouched, 151 is cut
  assert.equal(sanitizeName('c'.repeat(150)), 'c'.repeat(150));
  assert.equal(sanitizeName('c'.repeat(151)), 'c'.repeat(150));
});

test('sanitizeName: an extension longer than 20 characters is part of the base and cut', () => {
  const ext = 'x'.repeat(21);
  const out = sanitizeName(`${'a'.repeat(200)}.${ext}`) as string;
  assert.equal(out.length, 150);
  assert.ok(!out.includes('.'));
  // a 20 character extension is still an extension
  const ok = sanitizeName(`${'a'.repeat(200)}.${'y'.repeat(20)}`) as string;
  assert.equal(ok.length, 150);
  assert.ok(ok.endsWith(`.${'y'.repeat(20)}`));
});

test('sanitizeName: cutting never leaves trailing dots or spaces or half a surrogate pair', () => {
  const spaced = sanitizeName(`${'a'.repeat(148)}   ${'b'.repeat(50)}`) as string;
  assert.ok(!/[. ]$/.test(spaced));
  const emoji = sanitizeName('\u{1F600}'.repeat(200)) as string;
  assert.ok(emoji.length <= 150);
  assert.equal(emoji, Array.from(emoji).join(''));
  assert.ok(!/[\uD800-\uDBFF]$/.test(emoji));
  assert.ok(!/^[\uDC00-\uDFFF]/.test(emoji));
  // a reserved name that needs a prefix still fits
  assert.ok((sanitizeName(`con.${'z'.repeat(300)}`) as string).length <= 150);
  const dots = sanitizeName(`${'a'.repeat(149)}.${'b'.repeat(10)}`) as string;
  assert.ok(dots.length <= 150);
});

test('sanitizeName: very long input is refused', () => {
  assert.equal(sanitizeName('a'.repeat(2000)) !== null, true);
  assert.equal(sanitizeName('a'.repeat(2001)), null);
  assert.equal(sanitizeName('..\\'.repeat(1000)), null);
  assert.equal(sanitizeName('a'.repeat(100000)), null);
});

test('sanitizeName: is idempotent', () => {
  for (const raw of ['con', 'a:b', '..\\x', 'x'.repeat(400) + '.txt', 'a\u202Eb', '\u{1F600}'.repeat(200)]) {
    const once = sanitizeName(raw) as string;
    assert.equal(sanitizeName(once), once, raw.slice(0, 10));
  }
});

test('uniqueName', () => {
  const taken = (...names: string[]) => (c: string) => names.includes(c);
  assert.equal(uniqueName('a.txt', taken()), 'a.txt');
  assert.equal(uniqueName('a.txt', taken('a.txt')), 'a (2).txt');
  assert.equal(uniqueName('a.txt', taken('a.txt', 'a (2).txt')), 'a (3).txt');
  assert.equal(uniqueName('a.txt', taken('a.txt', 'a (3).txt')), 'a (2).txt');
  assert.equal(uniqueName('.bashrc', taken('.bashrc')), '.bashrc (2)');
  assert.equal(uniqueName('noext', taken('noext')), 'noext (2)');
  assert.equal(uniqueName('a.tar.gz', taken('a.tar.gz')), 'a.tar (2).gz');
});

test('uniqueName: gives up after 10 000 tries by throwing', () => {
  let calls = 0;
  assert.throws(() => uniqueName('a.txt', () => { calls++; return true; }));
  assert.ok(calls <= 10_001, `calls ${calls}`);
  assert.ok(calls >= 10_000, `calls ${calls}`);
  // 9 998 taken suffixes still succeed
  const names = new Set<string>(['a.txt']);
  for (let i = 2; i <= 9_999; i++) names.add(`a (${i}).txt`);
  assert.equal(uniqueName('a.txt', (c) => names.has(c)), 'a (10000).txt');
});

test('isInside: windows', () => {
  const w = { platform: 'win32' } as const;
  const base = 'C:\\Users\\me\\Downloads\\Rabtix';
  assert.equal(isInside(base, `${base}\\x`, w), true);
  assert.equal(isInside(base, `${base}\\sub\\x.txt`, w), true);
  assert.equal(isInside(base, `${base}/x`, w), true);
  assert.equal(isInside(base, `${base}\\.\\x`, w), true);
  assert.equal(isInside(base, `${base}\\sub\\..\\x`, w), true);
  assert.equal(isInside(base, base, w), false);
  assert.equal(isInside(base, `${base}\\`, w), false);
  assert.equal(isInside(base, `${base}\\..\\x`, w), false);
  assert.equal(isInside(base, `${base}\\..`, w), false);
  assert.equal(isInside(base, `${base}2\\x`, w), false);
  assert.equal(isInside(base, `${base}x`, w), false);
  assert.equal(isInside(base, 'C:\\x', w), false);
  assert.equal(isInside(base, 'D:\\Users\\me\\Downloads\\Rabtix\\x', w), false);
  assert.equal(isInside(base, '\\\\server\\share\\x', w), false);
  assert.equal(isInside(base, '\\\\?\\C:\\x', w), false);
  assert.equal(isInside(base, 'x', w), false);
  assert.equal(isInside(base, '\\x', w), false);
  assert.equal(isInside(base, 'C:x', w), false);
  assert.equal(isInside(base, '', w), false);
  assert.equal(isInside(base, `${base}\\x\u0000`, w), false);
  assert.equal(isInside('C:\\Rabtix', 'C:\\Rabtix', w), false);
  assert.equal(isInside('C:\\Rabtix', 'C:\\Rabtix2\\x', w), false);
  assert.equal(isInside('C:\\Rabtix', 'C:\\Rabtix\\..\\x', w), false);
  assert.equal(isInside('C:\\Rabtix\\', 'C:\\Rabtix\\a', w), true);
  assert.equal(isInside('C:\\', 'C:\\a', w), true);
  assert.equal(isInside('C:\\', 'C:\\', w), false);
  assert.equal(isInside('relative', 'relative\\x', w), false);
});

test('isInside: windows is case-insensitive by default, and the option can turn it off', () => {
  const base = 'C:\\Rabtix';
  assert.equal(isInside(base, 'c:\\RABTIX\\x', { platform: 'win32' }), true);
  assert.equal(isInside(base, 'c:\\RABTIX\\x', { platform: 'win32', caseInsensitive: false }), false);
  assert.equal(isInside(base, 'C:\\Rabtix\\x', { platform: 'win32', caseInsensitive: false }), true);
  assert.equal(isInside('/srv/Rabtix', '/srv/rabtix/x', { platform: 'posix' }), false);
  assert.equal(isInside('/srv/Rabtix', '/srv/rabtix/x', { platform: 'posix', caseInsensitive: true }), true);
});

test('isInside: posix', () => {
  const p = { platform: 'posix' } as const;
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/x', p), true);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/a/b/../c', p), true);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix', p), false);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/', p), false);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix2/x', p), false);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/../x', p), false);
  assert.equal(isInside('/srv/rabtix', '/etc/passwd', p), false);
  assert.equal(isInside('/srv/rabtix', 'x', p), false);
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/x\u0000', p), false);
  assert.equal(isInside('/srv/rabtix/', '/srv/rabtix/x', p), true);
  assert.equal(isInside('/', '/x', p), true);
  assert.equal(isInside('/', '/', p), false);
  // a backslash is an ordinary character on POSIX
  assert.equal(isInside('/srv/rabtix', '/srv/rabtix/..\\x', p), true);
});

test('isInside: non-strings are never inside', () => {
  assert.equal(isInside(undefined as unknown as string, '/a', { platform: 'posix' }), false);
  assert.equal(isInside('/a', 5 as unknown as string, { platform: 'posix' }), false);
});

test('sanitized names joined to a base are always inside it (both platforms)', () => {
  const cases: Array<[string, 'win32' | 'posix']> = [['C:\\Users\\me\\Rabtix', 'win32'], ['/srv/rabtix', 'posix']];
  const sep = { win32: '\\', posix: '/' } as const;
  for (const [base, platform] of cases) {
    for (const raw of ['..\\..\\x', 'C:\\x', '\\\\server\\share\\x', '/etc/passwd', 'con', '..', '.', 'a:b', 'x'.repeat(400)]) {
      const name = sanitizeName(raw) as string;
      assert.equal(isInside(base, `${base}${sep[platform]}${name}`, { platform }), true, `${platform} ${raw.slice(0, 12)}`);
    }
  }
});

test('uniqueName: the result never exceeds 150 UTF-16 units and keeps the extension', () => {
  const long = `${'a'.repeat(145)}.jpeg`; // exactly 150
  const out = uniqueName(long, (c) => c === long);
  assert.ok(out.length <= 150, `length ${out.length}`);
  assert.ok(out.endsWith(' (2).jpeg'));
  assert.equal(out, `${'a'.repeat(145 - 4)} (2).jpeg`);
  // a name of 150 with no extension
  const bare = 'b'.repeat(150);
  const o2 = uniqueName(bare, (c) => c === bare);
  assert.equal(o2.length, 150);
  assert.ok(o2.endsWith(' (2)'));
  // many collisions: still within limit, bigger numbers need more room
  const taken = new Set<string>([long]);
  for (let i = 2; i <= 120; i++) taken.add(uniqueName(long, (c) => taken.has(c)));
  assert.ok([...taken].every((n) => n.length <= 150 && n.endsWith('.jpeg')));
  assert.equal(taken.size, 120);
  // never splits a surrogate pair
  const emoji = `${'\u{1F600}'.repeat(74)}.png`; // 148 + 4 = 152 -> use 73
  const e = `${'\u{1F600}'.repeat(72)}.png`; // 144 + 4 = 148
  const o3 = uniqueName(e, (c) => c === e);
  assert.ok(o3.length <= 150);
  assert.equal(o3, Array.from(o3).join(''));
  assert.ok(!/[\uD800-\uDBFF] \(/.test(o3));
  void emoji;
});

test('isInside: components ending in dot or space, or containing a colon, are not inside', () => {
  const w = { platform: 'win32' } as const;
  const base = 'C:\\Rabtix';
  for (const bad of ['x.', 'x ', 'sub.\\x', 'sub \\x', 'a:b', 'x.txt:Zone.Identifier', 'x\\y:', 'x\\..\\y.']) {
    assert.equal(isInside(base, `${base}\\${bad}`, w), false, bad);
  }
  assert.equal(isInside(base, `${base}\\x.txt`, w), true);
  assert.equal(isInside(base, `${base}\\x y`, w), true);
  assert.equal(isInside('/srv/d', '/srv/d/x.', { platform: 'posix' }), false);
  assert.equal(isInside('/srv/d', '/srv/d/a:b', { platform: 'posix' }), false);
});

test('M3: a name that looks like the agent part-file pattern is prefixed', () => {
  assert.equal(sanitizeName(`dashy-${'ab'.repeat(12)}.part`), `_dashy-${'ab'.repeat(12)}.part`);
  assert.equal(sanitizeName('DASHY-0F.PART'), '_DASHY-0F.PART');
  assert.equal(sanitizeName('dashy-zz.part'), 'dashy-zz.part');
});

test('a received desktop.ini cannot change how the folder looks', () => {
  assert.equal(sanitizeName('Desktop.ini'), '_Desktop.ini');
});
