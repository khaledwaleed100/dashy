// Files dropped on the window. A browser gives no path, so the bytes are copied to <dir>/<drop>/<n> first and
// offered from there. The copies go when the offer ends, on cancel, after 10 quiet minutes, and at every start.
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sanitizeName } from './fileNames.ts';
import { fileSource, MAX_FILES, XFER_MSG, type OutSource } from './xfer.ts';

export const DROP_MSG = { gone: "That upload isn't there any more.", short: "That file didn't arrive whole. Try again." } as const;
const SPARE = 268_435_456, IDLE_MS = 600_000;

type File = { name: string; size: number; done: boolean; busy?: boolean; abort?: () => void };
type Drop = { files: File[]; last: number };

export function createOutbox(dir: string, o: { free?: () => Promise<number>; now?: () => number } = {}) {
  const now = o.now ?? Date.now;
  const free = o.free ?? (async () => {
    try { const s = await fs.statfs(dirname(dir)); return Number(s.bavail) * Number(s.bsize); } catch { return Number.MAX_SAFE_INTEGER; }
  });
  const drops = new Map<string, Drop>();
  let gate: Promise<unknown> = Promise.resolve(); // so two drops never count the same free bytes

  const remove = async (id: string) => {
    const d = drops.get(id);
    drops.delete(id);
    for (const f of d?.files ?? []) f.abort?.();
    if (d) await fs.rm(join(dir, id), { recursive: true, force: true }).catch(() => {});
  };
  const sweep = async () => { for (const [id, d] of drops) if (now() - d.last >= IDLE_MS) await remove(id); };
  setInterval(() => void sweep(), 30_000).unref();
  const find = (id: unknown): Drop => {
    const d = typeof id === 'string' ? drops.get(id) : undefined;
    if (!d) throw new Error(DROP_MSG.gone);
    return d;
  };

  const begin = async (list: unknown): Promise<string> => {
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_FILES) throw new Error(XFER_MSG.list);
    let total = 0;
    const files: File[] = list.map((x: { name?: unknown; size?: unknown } | null) => {
      const size = x?.size, name = typeof x?.name === 'string' ? sanitizeName(x.name) ?? 'file' : null;
      if (name === null || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(total + size)) throw new Error(XFER_MSG.list);
      total += size;
      return { name, size, done: false };
    });
    const coming = [...drops.values()].reduce((n, d) => n + d.files.reduce((m, f) => m + (f.done ? 0 : f.size), 0), 0);
    if (await free() < total + coming + SPARE) throw new Error(XFER_MSG.room);
    const id = randomBytes(12).toString('hex');
    await fs.mkdir(join(dir, id), { recursive: true });
    drops.set(id, { files, last: now() });
    return id;
  };

  return {
    start(list: unknown): Promise<string> {
      const p = gate.then(() => begin(list));
      gate = p.catch(() => {});
      return p;
    },
    // `body` must be exactly the file's size. abort: ends the request when the drop is cancelled.
    async write(id: string, n: number, body: AsyncIterable<Uint8Array>, how: { length?: number; abort?: () => void } = {}): Promise<void> {
      const d = find(id), f = d.files[n];
      if (!f || f.busy) throw new Error(DROP_MSG.gone);
      if (how.length !== undefined && how.length !== f.size) throw new Error(DROP_MSG.short);
      f.busy = true; f.done = false; f.abort = how.abort;
      const path = join(dir, id, String(n));
      let fh: fs.FileHandle | undefined, got = 0;
      try {
        fh = await fs.open(path, 'w');
        for await (const chunk of body) {
          if (drops.get(id) !== d) throw new Error(DROP_MSG.gone);
          if (got + chunk.length > f.size) throw new Error(DROP_MSG.short);
          await fh.writeFile(chunk);
          got += chunk.length;
          d.last = now();
        }
        if (got !== f.size) throw new Error(DROP_MSG.short);
        if (drops.get(id) !== d) throw new Error(DROP_MSG.gone);
        f.done = true;
      } finally {
        f.busy = false; f.abort = undefined;
        await fh?.close();
        if (!f.done) await fs.rm(path, { force: true }).catch(() => {});
      }
    },
    // The offer's sources; closing the last one deletes the folder. The drop is no longer the outbox's to expire.
    async take(id: unknown): Promise<OutSource[]> {
      const d = find(id);
      if (!d.files.every((f) => f.done)) throw new Error(DROP_MSG.short);
      drops.delete(id as string);
      const folder = join(dir, id as string);
      let left = d.files.length;
      return Promise.all(d.files.map(async (f, n) => {
        const path = join(folder, String(n)), source = await fileSource(path);
        return { ...source, name: f.name, close: async () => { await fs.rm(path, { force: true }); if (--left === 0) await fs.rm(folder, { recursive: true, force: true }); } };
      }));
    },
    cancel: async (id: unknown): Promise<void> => { if (typeof id === 'string') await remove(id); },
    sweep,
    // Everything, also what an earlier run left.
    async clear(): Promise<void> {
      for (const id of [...drops.keys()]) await remove(id);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}
export type Outbox = ReturnType<typeof createOutbox>;
