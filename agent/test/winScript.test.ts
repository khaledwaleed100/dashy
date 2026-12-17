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
