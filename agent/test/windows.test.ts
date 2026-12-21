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
