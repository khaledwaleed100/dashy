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
  assert.ok(b.includes('ExcludeClipboardContentFromMonitorProcessing'));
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
