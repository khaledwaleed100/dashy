import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { isInside } from './fileNames.ts';
import type { FileStore, OutFile } from './files.ts';

// The real FileStore on Node `fs`. The hub deals only in sanitised NAMES and opaque handles; every path is built here,
// from a name the hub got from sanitizeName or from this store's own listing, and re-checked with isInside.
const PART = /^dashy-[0-9a-f]{24}\.part$/;
const JUNK = new Set(['desktop.ini', 'thumbs.db']);
const BIG = Number.MAX_SAFE_INTEGER;

export function nodeFileStore(o: { dir: string; outDir?: string; free?: () => Promise<number> }): FileStore {
  const { dir } = o;
  const outDirRaw = o.outDir ?? join(dir, 'To phone');
  const parts = new Map<string, { path: string; fh: fs.FileHandle; pos: number }>();
  let lock: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => { const p = lock.then(fn); lock = p.then(() => undefined, () => undefined); return p; };
  let warned = false;

  // realpath of the base folders, resolved once (after creating them).
  let bases: Promise<{ base: string; out: string }> | undefined;
  const ready = () => bases ??= (async () => {
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(outDirRaw, { recursive: true });
    return { base: await fs.realpath(dir), out: await fs.realpath(outDirRaw) };
  })().catch((e) => { bases = undefined; throw e; });
  const under = async (which: 'base' | 'out', name: string): Promise<string> => {
    if (typeof name !== 'string' || name === '' || /[\\/\0]/.test(name) || name === '.' || name === '..') throw new Error('path escapes the folder'); // a single component only
    const b = (await ready())[which];
    const p = join(b, name);
    if (!isInside(b, p)) throw new Error('path escapes the folder');
    return p;
  };

  return {
    async freeBytes() {
      if (o.free) return o.free();
      await ready();
      try {
        const s = await (fs as unknown as { statfs: (p: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }> }).statfs(dir);
        return Number(s.bavail) * Number(s.bsize);
      } catch {
        if (!warned) { warned = true; console.warn('Free disk space cannot be read here; assuming plenty.'); }
        return BIG;
      }
    },

    async createPart(_name) {
      const { base } = await ready();
      for (let i = 0; i < 5; i++) {
        const handle = randomBytes(12).toString('hex');
        const path = join(base, `dashy-${randomBytes(12).toString('hex')}.part`);
        if (!isInside(base, path)) throw new Error('path escapes the folder');
        try {
          const fh = await fs.open(path, 'wx');
          parts.set(handle, { path, fh, pos: 0 });
          return { handle };
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
      }
      throw new Error('could not create a part file');
    },

    async append(handle, bytes) {
      const p = parts.get(handle);
      if (!p) throw new Error('no such part');
      let off = 0;
      while (off < bytes.length) {
        const { bytesWritten } = await p.fh.write(bytes, off, bytes.length - off, p.pos + off);
        if (bytesWritten <= 0) throw new Error('short write');
        off += bytesWritten;
      }
      p.pos += bytes.length;
    },

    async finalize(handle, finalName) {
      const p = parts.get(handle);
      if (!p) throw new Error('no such part');
      const dest = await under('base', finalName);
      await p.fh.sync();
      await p.fh.close();
      const reopen = async () => { p.fh = await fs.open(p.path, 'r+'); }; // keep the part usable if the rename fails
      try {
        await locked(async () => {
          try {
            await fs.link(p.path, dest); // atomic and refuses an existing name
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e;
            // a file system without hard links: exists check + rename under the store's lock
            if (await fs.lstat(dest).then(() => true, () => false)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
            await fs.rename(p.path, dest);
            return;
          }
          await fs.unlink(p.path);
        });
      } catch (e) { await reopen().catch(() => undefined); throw e; }
      parts.delete(handle);
    },

    async exists(name) {
      try { await fs.lstat(await under('base', name)); return true; } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'ENOENT' ? false : true; // anything odd counts as taken
      }
    },

    async discard(handle) {
      const p = parts.get(handle);
      if (!p) return;
      parts.delete(handle);
      await p.fh.close().catch(() => undefined);
      await fs.rm(p.path, { force: true });
    },

    async cleanStale() {
      const { base } = await ready();
      for (const e of await fs.readdir(base, { withFileTypes: true })) {
        if (!e.isFile() || !PART.test(e.name)) continue; // only this agent's own pattern; a user's own x.part stays
        const p = join(base, e.name);
        if (isInside(base, p)) await fs.rm(p, { force: true });
      }
    },

    async listOut() {
      const { out } = await ready();
      const res: OutFile[] = [];
      for (const e of await fs.readdir(out, { withFileTypes: true })) {
        if (e.name.startsWith('.') || JUNK.has(e.name.toLowerCase()) || !e.isFile()) continue; // dirent: symlinks and folders are not isFile
        let p: string;
        try { p = await under('out', e.name); } catch { continue; }
        try {
          const st = await fs.lstat(p);
          if (st.isFile()) res.push({ name: e.name, size: st.size, at: st.mtimeMs });
        } catch { /* vanished mid-listing */ }
      }
      return res;
    },

    async readOut(name, offset, length) {
      const { out } = await ready();
      const p = await under('out', name);
      if (!(await fs.lstat(p)).isFile()) throw new Error('not a regular file');
      const fh = await fs.open(p, 'r');
      try {
        const real = await fs.realpath(p);
        if (!isInside(out, real)) throw new Error('escapes the To phone folder');
        const st = await fh.stat();
        if (!st.isFile()) throw new Error('not a regular file');
        const want = Math.max(0, Math.min(length, st.size - offset));
        const buf = Buffer.alloc(want);
        let got = 0;
        while (got < want) {
          const { bytesRead } = await fh.read(buf, got, want - got, offset + got);
          if (bytesRead === 0) break;
          got += bytesRead;
        }
        return { data: new Uint8Array(buf.buffer, buf.byteOffset, got), size: st.size };
      } finally { await fh.close(); }
    },
  };
}
