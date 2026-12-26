import { test, mock } from 'node:test';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { nodeFileStore } from '../src/nodeFileStore.ts';

const tmp = () => fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'dashy-store-')));
// Everything counts as old at once. Not 0: a file just written can carry a time a fraction of a millisecond ahead of
// Date.now() (which drops the fraction), and would then be kept now and then.
const AT_ONCE = -1000;
const mk = () => { const root = tmp(), dir = join(root, 'Rabtix'), outDir = join(dir, 'To phone'); return { root, dir, outDir, store: nodeFileStore({ dir, listTtlMs: 0, staleAfterMs: AT_ONCE }) }; };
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
  assert.deepEqual(fs.readdirSync(root), ['Rabtix']);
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

// Force one fs/promises function to misbehave for a path pattern, for the duration of fn.
async function patched<K extends 'unlink' | 'link' | 'lstat'>(name: K, when: (a: string) => boolean, err: string, fn: () => Promise<void>) {
  const orig = (fsp as any)[name];
  (fsp as any)[name] = async (...a: any[]) => { if (when(String(a[a.length - 1] ?? a[0])) || when(String(a[0]))) throw Object.assign(new Error(err), { code: err }); return orig(...a); };
  syncBuiltinESMExports();
  try { await fn(); } finally { (fsp as any)[name] = orig; syncBuiltinESMExports(); }
}

test('I1: link succeeded but unlinking the part fails (EPERM): the file is saved once, success, part left for cleanStale', async () => {
  const { dir, store } = mk();
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('data'));
  await patched('unlink', (p) => p.endsWith('.part'), 'EPERM', async () => { await store.finalize(handle, 'a.txt'); });
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'data');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('a')), ['a.txt']);
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.part')).length, 1, 'leftover part');
  await store.discard(handle); // handle already forgotten: no-op
  await store.cleanStale();
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.part')), []);
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'data');
});

test('M1: without hard links, only ENOENT from lstat means the name is free (EACCES never renames over it)', async () => {
  const { dir, store } = mk();
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('data'));
  await patched('link', () => true, 'EPERM', async () => {
    await patched('lstat', (p) => p.endsWith('a.txt'), 'EACCES', async () => { await assert.rejects(store.finalize(handle, 'a.txt')); });
    assert.equal(fs.existsSync(join(dir, 'a.txt')), false);
    await store.finalize(handle, 'a.txt'); // the fallback works when the name is really free
  });
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'data');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.part')), []);
  const h2 = (await store.createPart('a.txt')).handle;
  await store.append(h2, bytes('other'));
  await patched('link', () => true, 'EPERM', async () => { await assert.rejects(store.finalize(h2, 'a.txt')); });
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'data', 'never overwritten');
});

test('I2: cleanStale never deletes a live part (this store, or another store that just saw it written)', async () => {
  const { dir, store } = mk();
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('x'));
  await store.cleanStale(); // everything is old here: only the live-handle rule protects it
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.part')).length, 1);
  const second = nodeFileStore({ dir }); // a second agent: default minimum age
  await second.cleanStale();
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.part')).length, 1);
  await store.append(handle, bytes('y')); await store.finalize(handle, 'a.txt');
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'xy');
  const stale = join(dir, `dashy-${'ef'.repeat(12)}.part`);
  fs.writeFileSync(stale, 'old'); const old = new Date(Date.now() - 3_600_000); fs.utimesSync(stale, old, old);
  await second.cleanStale();
  assert.equal(fs.existsSync(stale), false, 'an hour-old part is stale');
});

test('I3: the folders deleted while running are recreated and the next call works', async () => {
  const { root, dir, outDir, store } = mk();
  await store.listOut(); await store.freeBytes();
  fs.rmSync(join(root), { recursive: true, force: true });
  assert.deepEqual(await store.listOut(), []);
  assert.ok(fs.existsSync(outDir));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok((await store.freeBytes()) > 0);
  fs.rmSync(dir, { recursive: true, force: true });
  const { handle } = await store.createPart('a.txt');
  await store.append(handle, bytes('ok')); await store.finalize(handle, 'a.txt');
  assert.equal(fs.readFileSync(join(dir, 'a.txt'), 'utf8'), 'ok');
  fs.rmSync(dir, { recursive: true, force: true });
  await store.cleanStale();
  assert.deepEqual(await store.listOut(), []);
});

test('I4: the listing is cached for the TTL and shared by concurrent callers; 2000 files list fast when warm', async () => {
  const root = tmp(), dir = join(root, 'D'), outDir = join(dir, 'To phone');
  let t = 1000;
  const store = nodeFileStore({ dir, now: () => t, listTtlMs: 1000 });
  assert.deepEqual(await store.listOut(), []);
  fs.writeFileSync(join(outDir, 'a.txt'), 'a');
  assert.deepEqual(await store.listOut(), [], 'within the TTL: no new readdir');
  t += 999; assert.equal((await store.listOut()).length, 0);
  t += 2; assert.deepEqual((await store.listOut()).map((f) => f.name), ['a.txt'], 'after the TTL: listed again');
  const [x, y] = [store.listOut(), store.listOut()];
  assert.equal(x, y, 'concurrent callers share one listing');
  for (let i = 0; i < 2000; i++) fs.writeFileSync(join(outDir, `f${i}.txt`), 'x');
  t += 5000;
  const cold = await store.listOut(); assert.equal(cold.length, 2001);
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) await store.listOut();
  assert.ok((performance.now() - t0) / 100 < 50, 'warm list under 50 ms');
});

test('handles close on every path: refused finalize then discard leaves no extra open files', async (t) => {
  if (!fs.existsSync('/proc/self/fd')) return t.skip('no /proc');
  const { store } = mk();
  const fds = () => fs.readdirSync('/proc/self/fd').length;
  const h0 = (await store.createPart('warm')).handle; await store.discard(h0);
  const before = fds();
  const h = (await store.createPart('a.txt')).handle; await store.append(h, bytes('x'));
  await assert.rejects(store.finalize(h, '../bad'));
  await store.discard(h);
  const h2 = (await store.createPart('b')).handle; await store.append(h2, bytes('x')); await store.finalize(h2, 'b.txt');
  assert.equal(fds(), before);
});

test('cleanStale: one undeletable part does not stop the sweep (later leftovers still go); the failure is logged once', async () => {
  const { dir } = mk();
  fs.mkdirSync(dir, { recursive: true });
  const bad = `dashy-${'aa'.repeat(12)}.part`, good = `dashy-${'bb'.repeat(12)}.part`;
  fs.writeFileSync(join(dir, bad), 'x'); fs.writeFileSync(join(dir, good), 'y');
  const store = nodeFileStore({ dir, staleAfterMs: AT_ONCE });
  const orig = fsp.rm; const warn = mock.method(console, 'warn', () => {});
  (fsp as any).rm = async (p: any, ...a: any[]) => { if (String(p).endsWith(bad)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return (orig as any)(p, ...a); };
  syncBuiltinESMExports();
  try { await store.cleanStale(); await store.cleanStale(); } finally { (fsp as any).rm = orig; syncBuiltinESMExports(); warn.mock.restore(); }
  assert.equal(fs.existsSync(join(dir, good)), false, 'the deletable leftover was removed');
  assert.equal(fs.existsSync(join(dir, bad)), true);
  assert.equal(warn.mock.calls.length, 1, 'logged once, rate-limited');
});

test('a folder the user chose is never made again; parts stay with the folder they started in', async () => {
  const root = tmp(), first = join(root, 'Rabtix'), chosen = join(root, 'mine');
  const store = nodeFileStore({ dir: first, home: root });
  assert.equal((await store.room()).folder, 'Rabtix');
  const { handle } = await store.createPart('a.txt');
  fs.mkdirSync(chosen);
  await store.setDir(chosen, false);
  assert.equal(await store.exists('a.txt', handle), false);
  await store.finalize(handle, 'a.txt');
  assert.ok(fs.existsSync(join(first, 'a.txt')));
  assert.equal((await store.room()).folder, 'mine');
  fs.rmSync(chosen, { recursive: true });
  await assert.rejects(store.room(), /isn't there/);
  await assert.rejects(store.createPart('b'), /isn't there/);
  assert.equal(fs.existsSync(chosen), false);
  fs.rmSync(root, { recursive: true, force: true });
});
