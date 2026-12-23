import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPhoto, PHOTO_MAX, readLook } from '../src/look.ts';

test('unknown look values fall back', () => {
  assert.deepEqual(readLook(undefined), { theme: 'mint', mode: 'system', photo: null });
  assert.deepEqual(readLook({ theme: 'neon', mode: 3, photo: 'x', more: 1 }), { theme: 'mint', mode: 'system', photo: null });
  assert.deepEqual(readLook({ theme: 'sand', mode: 'dark', photo: 7 }), { theme: 'sand', mode: 'dark', photo: 7 });
});

test('the photo must be a JPEG of at most 8 MB', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashy-look-')), photo = createPhoto(dir);
  assert.equal(photo.has(), false);
  assert.equal(await photo.read(), null);
  await assert.rejects(photo.put(Buffer.from('GIF89a')), /photo/);
  await assert.rejects(photo.put(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(PHOTO_MAX)])), /photo/);
  assert.equal(photo.has(), false);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await photo.put(jpg);
  assert.deepEqual(await photo.read(), jpg);
  await photo.remove();
  await photo.remove();
  assert.equal(photo.has(), false);
  rmSync(dir, { recursive: true });
});
