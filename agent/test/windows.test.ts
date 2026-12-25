import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { importPicture, putCopy } from '../src/windows.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('importPicture: WebP stays "not supported"; a helper failure becomes a plain sentence and leaves no file behind', async () => {
  await assert.rejects(importPicture({ call: async () => 'x' }, 'data:image/webp;base64,AAAA'), (e: Error) => e.message === "That picture type isn't supported.");
  let file = '';
  const raw = new Error('Exception calling "FromFile" with "1" argument(s): C:\\Users\\me\\AppData\\Local\\Temp\\dashy-clips\\x.png');
  await assert.rejects(importPicture({ call: async (_o, _l, extra) => { file = String(extra?.file); throw raw; } }, PNG), (e: Error) => e.message === "Couldn't read that picture.");
  assert.ok(file && !existsSync(file), 'the temp file is removed');
  const ok = await importPicture({ call: async () => 'data:image/png;base64,PREVIEW' }, PNG);
  assert.equal(ok.preview, 'data:image/png;base64,PREVIEW');
  await (await import('node:fs/promises')).rm(ok.file, { force: true });
});

import { normaliseMixer } from '../src/windows.ts';

test('normaliseMixer: a bare object becomes a list, empty stays empty, null stays null', () => {
  const r = { app: 'chrome', name: 'Chrome', volume: 40, muted: false, active: true };
  assert.deepEqual(normaliseMixer(r), [r]);
  assert.deepEqual(normaliseMixer([r, r]), [r, r]);
  assert.deepEqual(normaliseMixer([]), []);
  assert.deepEqual(normaliseMixer(''), []);
  assert.equal(normaliseMixer(null), null);
  assert.equal(normaliseMixer(undefined), null);
});

import { composePowerState, mixerSetResult, mixerMuteResult } from '../src/windows.ts';

test('composePowerState: one helper answer carries holding, screen and mode; missing or null parts become safe values', () => {
  assert.deepEqual(composePowerState({ holding: true, screen: true, mode: 'performance' }), { holding: true, screen: true, mode: 'performance' });
  assert.deepEqual(composePowerState(null), { holding: false, screen: false, mode: null });
  assert.deepEqual(composePowerState(undefined), { holding: false, screen: false, mode: null });
  assert.deepEqual(composePowerState({ holding: false, screen: true, mode: 'balanced' }), { holding: false, screen: false, mode: 'balanced' });
  assert.equal(composePowerState({ holding: false, screen: false, mode: 'nonsense' }).mode, null);
  assert.equal(composePowerState({ holding: true, screen: false, mode: null }).mode, null);
});

test('mixerSet / mixerMute results: only a real true is "set", only a real boolean is a mute state, anything else is null', () => {
  assert.equal(mixerSetResult(true), true);
  for (const v of [false, null, undefined, 'true', 1]) assert.equal(mixerSetResult(v), false, String(v));
  assert.equal(mixerMuteResult(true), true);
  assert.equal(mixerMuteResult(false), false);
  for (const v of [null, undefined, 'true', 0]) assert.equal(mixerMuteResult(v), null, String(v));
});

import { readFileSync } from 'node:fs';
test('windowsBackend exposes an input sink built on INPUT_PS1 and a separate worker, never WORKER_PS1', () => {
  const src = readFileSync(new URL('../src/windows.ts', import.meta.url), 'utf8');
  assert.match(src, /input: windowsInputSink\(\{ spawn: createInputWorker, owesRelease: true \}\)/);
  const fn = src.slice(src.indexOf('export function createInputWorker'), src.indexOf('// A phone picture'));
  assert.ok(fn.includes('INPUT_PS1') && !fn.includes('WORKER_PS1'));
  assert.ok(fn.includes('laptop-dashboard-input.ps1'), 'its own script file');
});

test('putCopy: text goes straight to the clipboard; a picture through a file that is gone afterwards, also after a failure', async () => {
  const seen: unknown[] = [];
  let there = false, file = '';
  const w = (fail: boolean) => ({ call: async (op: string, _l?: number, x?: Record<string, unknown>) => { seen.push(op); file = String(x?.file ?? ''); there = !!file && existsSync(file); if (fail) throw new Error('busy'); return null; } });
  await putCopy(w(false), { kind: 'text', text: 'a' });
  await putCopy(w(false), { kind: 'image', png: Buffer.from('png'), preview: '' });
  assert.deepEqual(seen, ['clipSetText', 'clipSetImageFile']);
  assert.ok(there && !existsSync(file));
  await assert.rejects(putCopy(w(true), { kind: 'image', png: Buffer.from('png'), preview: '' }));
  assert.ok(there && !existsSync(file));
});
