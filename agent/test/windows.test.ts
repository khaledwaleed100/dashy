import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { importPicture } from '../src/windows.ts';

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

import { composePowerState } from '../src/windows.ts';

test('composePowerState: missing or null helper answers become safe values', () => {
  assert.deepEqual(composePowerState({ holding: true, screen: true }, 'performance'), { holding: true, screen: true, mode: 'performance' });
  assert.deepEqual(composePowerState(null, null), { holding: false, screen: false, mode: null });
  assert.deepEqual(composePowerState(undefined, undefined), { holding: false, screen: false, mode: null });
  assert.equal(composePowerState({ holding: false, screen: false }, 'nonsense').mode, null);
});
