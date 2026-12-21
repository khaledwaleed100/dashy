import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeClipFiles } from '../src/clipFiles.ts';

test('nodeClipFiles: reads, sizes, removes (missing file is fine), clearAll empties the folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dashy-clipfiles-'));
  try {
    const f = nodeClipFiles(dir);
    const a = join(dir, 'a.png'), b = join(dir, 'b.jpg');
    await writeFile(a, Buffer.from([1, 2, 3, 4]));
    await writeFile(b, 'xy');
    assert.deepEqual([...(await f.read(a))], [1, 2, 3, 4]);
    assert.equal(await f.size(a), 4);
    await f.remove(a);
    await f.remove(a); // already gone: no error
    assert.deepEqual(await readdir(dir), ['b.jpg']);
    await f.clearAll();
    assert.deepEqual(await readdir(dir), []);
    await rm(dir, { recursive: true });
    await f.clearAll(); // folder missing: created, no error
    assert.deepEqual(await readdir(dir), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('nodeClipFiles: clearAll removes subfolders too and works on an existing nested folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dashy-clipfiles-'));
  try {
    await mkdir(join(dir, 'sub'));
    await writeFile(join(dir, 'sub', 'x'), 'x');
    await nodeClipFiles(dir).clearAll();
    assert.deepEqual(await readdir(dir), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
