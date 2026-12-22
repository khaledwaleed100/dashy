import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { nodeFileStore } from '../src/nodeFileStore.ts';

const tmp = () => fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'dashy-store-')));
const mk = () => { const root = tmp(), dir = join(root, 'Dashy'), outDir = join(dir, 'To phone'); return { root, dir, outDir, store: nodeFileStore({ dir }) }; };
const bytes = (s: string) => new Uint8Array(Buffer.from(s));

test('create / append / finalize: byte-identical, no .part left, handle is opaque', async () => {
  const { dir, store } = mk();
  const { handle } = await store.createPart('a.txt');
  assert.match(handle, /^[0-9a-f]+$/);
  assert.ok(!handle.includes('a.txt') && !handle.includes('/'));
  await store.append(handle, bytes('hello '));
  await store.append(handle, bytes('world'));
  await store.finalize(handle, 'a.txt');
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'hello world');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.part')), []);
  assert.equal(await store.exists('a.txt'), true);
  assert.equal(await store.exists('b.txt'), false);
});

test('two transfers of the same name get distinct part files; a user x.part is never touched', async () => {
  const { dir, store } = mk();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(join(dir, 'a.txt.part'), 'mine');
  fs.writeFileSync(join(dir, 'dashy-notmine.part'), 'mine too');
  const h1 = (await store.createPart('a.txt')).handle, h2 = (await store.createPart('a.txt')).handle;
  assert.notEqual(h1, h2);
  await store.append(h1, bytes('one')); await store.append(h2, bytes('two'));
  await store.finalize(h1, 'a.txt'); await store.finalize(h2, 'a (2).txt');
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'one');
  assert.equal(fs.readFileSync(join(dir, 'a (2).txt'), 'utf8'), 'two');
  assert.equal(fs.readFileSync(join(dir, 'a.txt.part'), 'utf8'), 'mine');
  await store.cleanStale();
  assert.equal(fs.readFileSync(join(dir, 'dashy-notmine.part'), 'utf8'), 'mine too');
});

test('finalize never overwrites an existing file', async () => {
  const { dir, store } = mk();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(join(dir, 'a.txt'), 'original');
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('new data'));
  await assert.rejects(store.finalize(handle, 'a.txt'));
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'original');
  assert.equal(await store.exists('a.txt'), true);
  await store.append(handle, bytes('!')); // still usable after the refusal
  await store.finalize(handle, 'a (2).txt');
  assert.equal(fs.readFileSync(join(dir, 'a (2).txt'), 'utf8'), 'new data!');
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'original');
});

test('finalize refuses a name that escapes the folder', async () => {
  const { root, dir, store } = mk();
  const { handle } = await store.createPart('x');
  for (const bad of ['../evil.txt', '..\\evil.txt', '/abs.txt', '']) await assert.rejects(store.finalize(handle, bad));
  assert.deepEqual(fs.readdirSync(root), ['Dashy']);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => !n.endsWith('.part') && n !== 'To phone'), []);
});

test('discard removes the part; unknown handle is a no-op', async () => {
  const { dir, store } = mk();
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('x'));
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.part')).length, 1);
  await store.discard(handle);
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.part')).length, 0);
  await store.discard(handle); await store.discard('nope');
  await assert.rejects(store.append(handle, bytes('x')));
});

test('cleanStale removes only dashy-<hex>.part files', async () => {
  const { dir, store } = mk();
  fs.mkdirSync(dir, { recursive: true });
  const mine = `dashy-${'ab'.repeat(12)}.part`;
  fs.writeFileSync(join(dir, mine), 'stale');
  for (const keep of ['x.part', 'dashy-zz.part', 'notes.txt', `${mine}.bak`]) fs.writeFileSync(join(dir, keep), 'keep');
  fs.mkdirSync(join(dir, `dashy-${'cd'.repeat(12)}.part`));
  await store.cleanStale();
  assert.deepEqual(fs.readdirSync(dir).sort(), [`dashy-${'cd'.repeat(12)}.part`, `${mine}.bak`, 'To phone', 'dashy-zz.part', 'notes.txt', 'x.part'].sort());
});

test('listOut: regular visible files only; creates the folder; skips folders, dotfiles, junk and symlinks', async () => {
  const { root, outDir, store } = mk();
  assert.deepEqual(await store.listOut(), []);
  assert.ok(fs.statSync(outDir).isDirectory());
  fs.writeFileSync(join(outDir, 'a.txt'), 'abc');
  fs.writeFileSync(join(outDir, '.hidden'), 'x');
  fs.writeFileSync(join(outDir, 'desktop.ini'), 'x');
  fs.writeFileSync(join(outDir, 'Thumbs.db'), 'x');
  fs.mkdirSync(join(outDir, 'sub')); fs.writeFileSync(join(outDir, 'sub', 'deep.txt'), 'x');
  fs.writeFileSync(join(root, 'secret.txt'), 'secret');
  try { fs.symlinkSync(join(root, 'secret.txt'), join(outDir, 'link.txt')); fs.symlinkSync(root, join(outDir, 'dirlink')); } catch { /* cannot symlink here */ }
  const l = await store.listOut();
  assert.deepEqual(l.map((f) => [f.name, f.size]), [['a.txt', 3]]);
  assert.ok(l[0].at > 0);
});

test('readOut: ranges, short final read, full data on big range; refuses unlisted names and escaping symlinks', async (t) => {
  const { root, dir, outDir, store } = mk();
  await store.listOut();
  const big = Buffer.alloc(1_000_000); for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 255;
  fs.writeFileSync(join(outDir, 'big.bin'), big);
  const r = await store.readOut('big.bin', 100, 900_000);
  assert.equal(r.size, 1_000_000); assert.equal(r.data.length, 900_000);
  assert.ok(Buffer.from(r.data).equals(big.subarray(100, 900_100)));
  const tail = await store.readOut('big.bin', 999_990, 262_144);
  assert.equal(tail.data.length, 10);
  assert.equal((await store.readOut('big.bin', 2_000_000, 10)).data.length, 0);
  fs.writeFileSync(join(dir, 'indir.txt'), 'x');
  for (const bad of ['indir.txt', '../indir.txt', '..\\indir.txt', 'missing', '', 'sub/../big.bin/..']) await assert.rejects(store.readOut(bad, 0, 10), bad);
  fs.writeFileSync(join(root, 'secret.txt'), 'secret');
  try { fs.symlinkSync(join(root, 'secret.txt'), join(outDir, 'link.txt')); } catch { t.diagnostic('symlinks not available: escape-by-symlink case skipped'); return; }
  await assert.rejects(store.readOut('link.txt', 0, 10));
  assert.ok(!(await store.listOut()).some((f) => f.name === 'link.txt'));
});

test('freeBytes: injected, or statfs of the folder', async () => {
  const { dir } = mk();
  assert.equal(await nodeFileStore({ dir, free: async () => 123 }).freeBytes(), 123);
  assert.ok((await nodeFileStore({ dir }).freeBytes()) > 0);
});
