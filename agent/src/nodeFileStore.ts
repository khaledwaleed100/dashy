import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, parse, relative } from 'node:path';
import { isInside } from './fileNames.ts';
import { XFER_MSG, type FileStore, type OutFile } from './xfer.ts';
import { stamp } from './log.ts';

// The real FileStore on Node `fs`. The hub deals only in sanitised NAMES and opaque handles; every path is built here,
// from a name the hub got from sanitizeName or from this store's own listing, and re-checked with isInside.
const PART = /^dashy-[0-9a-f]{24}\.part$/;
const JUNK = new Set(['desktop.ini', 'thumbs.db']);
const BIG = Number.MAX_SAFE_INTEGER;

const GONE = new Set(['ENOENT', 'ENOTDIR']);
const SYNC_EVERY = 8 * 1024 * 1024;
const STALE_MIN_AGE_MS = 600_000; // a part touched within the idle limit may belong to another running agent

export function nodeFileStore(o: { dir: string; own?: boolean; home?: string; outDir?: string; free?: () => Promise<number>; now?: () => number; listTtlMs?: number; staleAfterMs?: number }): FileStore {
  const { now = Date.now, listTtlMs = 1000, staleAfterMs = STALE_MIN_AGE_MS, home = homedir() } = o;
  let { dir, own = true } = o; // setDir() changes them
  const outDirRaw = () => o.outDir ?? join(dir, 'To phone');
  const parts = new Map<string, { path: string; fh: fs.FileHandle; pos: number; synced: number; base: string }>(); // base: the folder it started in
  let lock: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => { const p = lock.then(fn); lock = p.then(() => undefined, () => undefined); return p; };
  let warned = false, lastWarn = -Infinity;

  // realpath of the base folders, resolved once (after creating them).
  let bases: Promise<{ base: string; out: string }> | undefined;
  const ready = () => bases ??= (async () => {
    const at = dir, to = outDirRaw();
    if (own) await fs.mkdir(at, { recursive: true });
    else if (!await fs.stat(at).then((s) => s.isDirectory(), () => false)) throw new Error(XFER_MSG.folder); // the user's folder is never made again
    await fs.mkdir(to, { recursive: true });
    return { base: await fs.realpath(at), out: await fs.realpath(to) };
  })().catch((e) => { bases = undefined; throw e; });
  // The folders were deleted while the agent ran: forget the cached bases, recreate them, try once more.
  const again = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) {
      if (!GONE.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      bases = undefined; listCache = undefined;
      await ready();
      return fn();
    }
  };
  let listCache: { at: number; p: Promise<OutFile[]> } | undefined;
  const under = async (which: 'base' | 'out', name: string, within?: string): Promise<string> => {
    if (typeof name !== 'string' || name === '' || /[\\/\0]/.test(name) || name === '.' || name === '..') throw new Error('path escapes the folder'); // a single component only
    const b = within ?? (await ready())[which];
    const p = join(b, name);
    if (!isInside(b, p)) throw new Error('path escapes the folder');
    return p;
  };

  const list = async (): Promise<OutFile[]> => {
    const { out } = await ready();
    const names: string[] = [];
    // Hidden/system attribute files on Windows are not skipped: reading attributes needs a process spawn per call, too heavy here; dotfiles, desktop.ini and Thumbs.db are.
    for (const e of await fs.readdir(out, { withFileTypes: true })) {
      if (e.name.startsWith('.') || JUNK.has(e.name.toLowerCase()) || !e.isFile()) continue; // dirent: symlinks and folders are not isFile
      names.push(e.name);
    }
    const res: OutFile[] = [];
    for (let i = 0; i < names.length; i += 32) {
      await Promise.all(names.slice(i, i + 32).map(async (name) => {
        try {
          const st = await fs.lstat(await under('out', name));
          if (st.isFile()) res.push({ name, size: st.size, at: st.mtimeMs });
        } catch { /* vanished mid-listing */ }
      }));
    }
    return res;
  };

  const store: FileStore = {
    async freeBytes() {
      if (o.free) return o.free();
      await ready();
      try {
        const statfs = (fs as unknown as { statfs: (p: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }> }).statfs;
        const s = await again(() => statfs(dir));
        return Number(s.bavail) * Number(s.bsize);
      } catch {
        if (!warned) { warned = true; console.warn('Free disk space cannot be read here; assuming plenty.'); }
        return BIG;
      }
    },

    createPart: (_name) => again(async () => {
      const { base } = await ready();
      for (let i = 0; i < 5; i++) {
        const handle = randomBytes(12).toString('hex');
        const path = join(base, `dashy-${randomBytes(12).toString('hex')}.part`);
        if (!isInside(base, path)) throw new Error('path escapes the folder');
        try {
          const fh = await fs.open(path, 'wx');
          parts.set(handle, { path, fh, pos: 0, synced: 0, base });
          return { handle };
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
      }
      throw new Error('could not create a part file');
    }),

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
      if (p.pos - p.synced >= SYNC_EVERY) { await p.fh.datasync(); p.synced = p.pos; } // so the final sync at file.end stays quick on a 2 GB file
    },

    async finalize(handle, finalName) {
      const p = parts.get(handle);
      if (!p) throw new Error('no such part');
      const dest = await under('base', finalName, p.base);
      await p.fh.sync();
      await p.fh.close();
      const reopen = async () => { p.fh = await fs.open(p.path, 'r+'); }; // keep the part usable if the rename fails
      let linked = false;
      try {
        await locked(async () => {
          try {
            await fs.link(p.path, dest); // atomic and refuses an existing name
            linked = true;
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e;
            // a file system without hard links: exists check + rename under the store's lock; only ENOENT means "free"
            const free = await fs.lstat(dest).then(() => false, (er: NodeJS.ErrnoException) => { if (er.code === 'ENOENT') return true; throw er; });
            if (!free) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
            await fs.rename(p.path, dest);
          }
        });
      } catch (e) { await reopen().catch(() => undefined); throw e; }
      if (linked) { // the file IS saved now: a part that will not go away is left for cleanStale, never reported as a failure
        for (let i = 0; i < 2; i++) { try { await fs.unlink(p.path); break; } catch { /* retry once, then leave it */ } }
      }
      parts.delete(handle);
    },

    async exists(name, handle) {
      try { await fs.lstat(await under('base', name, handle === undefined ? undefined : parts.get(handle)?.base)); return true; } catch (e) {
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

    cleanStale: () => again(async () => {
      const { base } = await ready();
      let failed: Error | undefined;
      const live = new Set([...parts.values()].map((x) => x.path));
      for (const e of await fs.readdir(base, { withFileTypes: true })) {
        if (!e.isFile() || !PART.test(e.name)) continue; // only this agent's own pattern; a user's own x.part stays
        const p = join(base, e.name);
        if (!isInside(base, p) || live.has(p)) continue;
        try { if (now() - (await fs.lstat(p)).mtimeMs < staleAfterMs) continue; } catch { continue; } // recently written: maybe another agent's live transfer
        try { await fs.rm(p, { force: true }); } catch (er) { failed ??= er as Error; } // one undeletable file must not stop the sweep
      }
      if (failed) { const t = now(); if (t - lastWarn > 600_000) { lastWarn = t; console.warn(`${stamp()} could not delete an old partial file: ${failed.message}`); } }
    }),

    // One listing shared by concurrent callers and kept for listTtlMs: file.read asks for it on every chunk.
    listOut() {
      if (listCache && now() - listCache.at < listTtlMs) return listCache.p;
      const entry = { at: now(), p: again(list) };
      listCache = entry;
      entry.p.catch(() => { if (listCache === entry) listCache = undefined; });
      return entry.p;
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

    async setDir(next, mine) {
      dir = next; own = mine;
      bases = undefined; listCache = undefined;
    },

    async room() {
      await ready();
      if (!own && !await fs.stat(dir).then((s) => s.isDirectory(), () => false)) throw new Error(XFER_MSG.folder);
      const drive = parse(dir).root.replace(/[\\/]+$/, '');
      const inHome = relative(home, dir);
      const folder = inHome && !inHome.startsWith('..') && !isAbsolute(inHome) ? inHome : dir.slice(parse(dir).root.length);
      return { drive, folder, free: await store.freeBytes() };
    },
  };
  return store;
}
