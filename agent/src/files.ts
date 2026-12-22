import { randomBytes } from 'node:crypto';
import { sanitizeName, uniqueName } from './fileNames.ts';

// Send files: phone -> laptop transfers (begin / chunk / status / end / cancel) and the laptop's
// "To phone" folder (list / read). The hub deals only in sanitised NAMES and opaque handles; the
// FileStore owns every path (and re-checks containment with isInside). Nothing is ever visible
// under its final name until `end` has checked the size.
export type OutFile = { name: string; size: number; at: number };
export type FileStore = {
  freeBytes(): Promise<number>;
  createPart(name: string): Promise<{ handle: string }>;
  append(handle: string, bytes: Uint8Array): Promise<void>;
  finalize(handle: string, finalName: string): Promise<void>; // atomic, never overwrites (throws instead)
  exists(name: string): Promise<boolean>;
  discard(handle: string): Promise<void>;
  cleanStale(): Promise<void>;
  listOut(): Promise<OutFile[]>;
  readOut(name: string, offset: number, length: number): Promise<{ data: Uint8Array; size: number }>;
};
export type FilesHub = {
  begin(a: { name: unknown; size: unknown }): Promise<{ fileId: string; received: number }>;
  chunk(a: { fileId: unknown; offset: unknown; data: unknown }): Promise<{ received: number }>;
  status(fileId: unknown): Promise<{ received: number; size: number; name: string } | null>;
  end(fileId: unknown): Promise<{ name: string }>;
  cancel(fileId: unknown): Promise<{ saved: boolean; name?: string }>; // saved: true when the file had already been finalised
  list(): Promise<OutFile[]>;
  read(a: { name: unknown; offset: unknown; length: unknown }): Promise<{ data: string; size: number; eof: boolean }>;
  expire(): Promise<void>; // the server calls this on an interval; every call also expires lazily
};

export const MAX_CHUNK = 262_144, MAX_SIZE = 2_147_483_648, MAX_TRANSFERS = 4, IDLE_MS = 600_000, MAX_LIST = 200;
const MAX_B64 = 4 * Math.ceil(MAX_CHUNK / 3);
const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export const MSG = {
  name: "That name isn't allowed.",
  large: 'That file is too large to send (2 GB limit).',
  how: 'How big is that file?',
  space: "The laptop doesn't have enough free space for that file.",
  many: 'Too many transfers are running. Finish or cancel one first.',
  gone: "That transfer isn't running any more.",
  order: 'That file got out of order. Try again.',
  incomplete: "That file didn't arrive completely.",
  notOut: "That file isn't in the To phone folder any more.",
  chunk: "That part of the file isn't valid.",
  save: "The laptop couldn't save that file.",
  folder: "Couldn't read the To phone folder.",
} as const;

type Transfer = { id: string; name: string; size: number; received: number; handle: string; last: number; tail: Promise<unknown>; pending: number; accepted: boolean; saved?: string }; // accepted: passed the free-space check

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

export function createFiles(o: { store: FileStore; now?: () => number; idleMs?: number; newId?: () => string; storeTimeoutMs?: number }): FilesHub {
  const { store, now = Date.now, idleMs = IDLE_MS, newId = () => randomBytes(12).toString('hex'), storeTimeoutMs = 4000 } = o;
  const transfers = new Map<string, Transfer>();
  const quiet = (p: Promise<unknown>) => p.then(() => undefined, () => undefined);

  // Everything for one transfer runs one after another, in call order.
  const run = <T>(t: Transfer, fn: () => Promise<T>): Promise<T> => {
    if (t.pending === 0) t.last = now();
    t.pending++;
    const p = t.tail.then(fn);
    t.tail = quiet(p).then(() => { t.pending--; t.last = now(); });
    return p;
  };
  // A store that throws (even synchronously) from discard never reaches a caller.
  const discard = (handle: string): Promise<void> => quiet(Promise.resolve().then(() => store.discard(handle)));
  // Remove from the table at once (frees the slot), delete the .part after in-flight work.
  const drop = (t: Transfer): Promise<void> => {
    if (transfers.get(t.id) === t) transfers.delete(t.id);
    return quiet(t.tail.then(() => (t.saved === undefined ? store.discard(t.handle) : undefined)));
  };
  // From inside an operation of `t` itself (waiting on t.tail there would never finish).
  const dropNow = async (t: Transfer): Promise<void> => {
    if (transfers.get(t.id) === t) transfers.delete(t.id);
    await discard(t.handle);
  };
  // Idle for idleMs, or an operation stuck for that long (a store call that never settles): delete the .part.
  // Lazy sweeps start the discards without waiting for them; only expire() waits.
  const sweepStart = (): Promise<void>[] => {
    const t0 = now(), stale: Promise<void>[] = [];
    for (const t of [...transfers.values()]) if (t0 - t.last >= idleMs) stale.push(t.pending > 0 ? dropNow(t) : drop(t));
    return stale;
  };
  const sweep = (): void => { void sweepStart(); };
  const expire = async (): Promise<void> => { await Promise.all(sweepStart()); };
  // A store call that may never settle: reject after ms; a late result goes to onLate.
  const guard = <T>(p: Promise<T>, ms: number, onLate?: (v: T) => void): Promise<T> => new Promise<T>((res, rej) => {
    let done = false;
    const h = setTimeout(() => { done = true; rej(new Error(MSG.save)); }, ms);
    p.then((v) => { if (done) { onLate?.(v); return; } done = true; clearTimeout(h); res(v); },
      () => { if (done) return; done = true; clearTimeout(h); rej(new Error(MSG.save)); });
  });
  const live = (id: unknown): Transfer | undefined => (typeof id === 'string' ? transfers.get(id) : undefined);
  const mustLive = (id: unknown): Transfer => { const t = live(id); if (!t) throw new Error(MSG.gone); return t; };
  const stillMine = (t: Transfer) => { if (transfers.get(t.id) !== t) throw new Error(MSG.gone); };

  return {
    async begin(a) {
      sweep();
      const name = sanitizeName(a.name);
      if (name === null) throw new Error(MSG.name);
      const size = a.size;
      if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) throw new Error(MSG.how);
      if (size > MAX_SIZE) throw new Error(MSG.large);
      if (transfers.size >= MAX_TRANSFERS) throw new Error(MSG.many);
      const t: Transfer = { id: newId(), name, size, received: 0, handle: '', last: now(), tail: Promise.resolve(), pending: 0, accepted: false };
      transfers.set(t.id, t); // takes the slot before any await
      try {
        await run(t, async () => {
          // one deadline for the whole begin: it must answer before the server gives up (5 s)
          const until = performance.now() + storeTimeoutMs, left = () => Math.max(0, until - performance.now());
          const free = await guard(Promise.resolve().then(() => store.freeBytes()), left());
          // check and reserve in one synchronous step; only accepted transfers are owed their remaining bytes
          let others = 0;
          for (const x of transfers.values()) if (x.accepted) others += Math.max(0, x.size - x.received);
          if (!(free - others >= size * 1.1 + 104_857_600)) throw new Error(MSG.space);
          t.accepted = true;
          t.handle = (await guard(Promise.resolve().then(() => store.createPart(name)), left(), (r) => { void discard(r.handle); })).handle;
        });
      } catch (e) {
        if (transfers.get(t.id) === t) transfers.delete(t.id);
        if (t.handle) void discard(t.handle);
        throw e instanceof Error && (e.message === MSG.space || e.message === MSG.save) ? e : new Error(MSG.save);
      }
      if (transfers.get(t.id) !== t) { // swept or cancelled while the part was being created
        void discard(t.handle);
        throw new Error(MSG.gone);
      }
      return { fileId: t.id, received: 0 };
    },

    async chunk(a) {
      sweep();
      const t = mustLive(a.fileId);
      return run(t, async () => {
        stillMine(t);
        const { offset, data } = a;
        if (!isInt(offset) || offset < 0 || offset !== t.received) throw new Error(MSG.order);
        if (typeof data !== 'string' || data.length === 0 || data.length > MAX_B64 || !B64.test(data)) throw new Error(MSG.chunk);
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length === 0 || bytes.length > MAX_CHUNK || t.received + bytes.length > t.size) throw new Error(MSG.chunk);
        try { await store.append(t.handle, bytes); } catch {
          await dropNow(t); // a failed write may have left a partial chunk: the transfer cannot be trusted
          throw new Error(MSG.save);
        }
        if (transfers.get(t.id) !== t) { // swept or cancelled while writing: the write may have brought the .part back
          await discard(t.handle);
          throw new Error(MSG.gone);
        }
        t.received += bytes.length;
        return { received: t.received };
      });
    },

    async status(fileId) {
      sweep();
      const t = live(fileId);
      if (!t) return null;
      return run(t, async () => (transfers.get(t.id) === t ? { received: t.received, size: t.size, name: t.name } : null));
    },

    async end(fileId) {
      sweep();
      const t = mustLive(fileId);
      return run(t, async () => {
        stillMine(t);
        if (t.received !== t.size) { await dropNow(t); throw new Error(MSG.incomplete); }
        try {
          const taken = new Set<string>();
          let races = 0; // only lost renames count; names found taken just move on (uniqueName caps at 10 000)
          for (;;) {
            const candidate = uniqueName(t.name, (c) => taken.has(c));
            if (await store.exists(candidate)) { taken.add(candidate); continue; }
            try { await store.finalize(t.handle, candidate); } catch (e) {
              if (races < 20 && (await store.exists(candidate))) { races++; taken.add(candidate); continue; } // lost a race: next name
              throw e;
            }
            t.saved = candidate;
            transfers.delete(t.id);
            return { name: candidate };
          }
        } catch {
          await dropNow(t);
          throw new Error(MSG.save);
        }
      });
    },

    async cancel(fileId) {
      sweep();
      const t = live(fileId);
      if (!t) return { saved: false };
      await drop(t);
      return t.saved === undefined ? { saved: false } : { saved: true, name: t.saved };
    },

    async list() {
      sweep();
      let all: OutFile[];
      try { all = await store.listOut(); } catch { throw new Error(MSG.folder); }
      return all
        .map((f) => ({ name: f.name, size: f.size, at: f.at }))
        .sort((x, y) => y.at - x.at)
        .slice(0, MAX_LIST);
    },

    async read(a) {
      sweep();
      const { name, offset, length } = a;
      if (typeof name !== 'string') throw new Error(MSG.notOut);
      if (!isInt(offset) || offset < 0 || !isInt(length) || length < 1) throw new Error(MSG.chunk);
      let all: OutFile[];
      try { all = await store.listOut(); } catch { throw new Error(MSG.folder); }
      const listed = all.find((f) => f.name === name); // never join user text: use the listed entry
      if (!listed) throw new Error(MSG.notOut);
      const len = Math.min(length, MAX_CHUNK);
      let r: { data: Uint8Array; size: number };
      try { r = await store.readOut(listed.name, offset, len); } catch { throw new Error(MSG.notOut); }
      return { data: Buffer.from(r.data).toString('base64'), size: r.size, eof: offset + len >= r.size };
    },

    expire,
  };
}

// In-memory stand-in for tests and non-Windows development. `parts` is keyed by handle.
export function memoryFileStore(opts: { free?: number } = {}): FileStore & {
  files: Map<string, Uint8Array>;
  parts: Map<string, Uint8Array>;
  out: Map<string, { data: Uint8Array; at: number }>;
  putOut(name: string, data: Uint8Array, at?: number): void;
  log: unknown[][];
} {
  const files = new Map<string, Uint8Array>(), parts = new Map<string, Uint8Array>(), out = new Map<string, { data: Uint8Array; at: number }>();
  const log: unknown[][] = [];
  let n = 0, tick = 0;
  return {
    files, parts, out, log,
    putOut(name, data, at = ++tick) { out.set(name, { data, at }); },
    freeBytes: async () => opts.free ?? 1e15,
    createPart: async (name) => { log.push(['createPart', name]); const handle = `${name}.${++n}.part`; parts.set(handle, new Uint8Array(0)); return { handle }; },
    append: async (handle, bytes) => {
      const cur = parts.get(handle);
      if (!cur) throw new Error('no such part');
      const next = new Uint8Array(cur.length + bytes.length);
      next.set(cur); next.set(bytes, cur.length);
      parts.set(handle, next);
    },
    finalize: async (handle, finalName) => {
      log.push(['finalize', finalName]);
      const cur = parts.get(handle);
      if (!cur) throw new Error('no such part');
      if (files.has(finalName)) throw new Error('exists');
      files.set(finalName, cur); parts.delete(handle);
    },
    exists: async (name) => { log.push(['exists', name]); return files.has(name); },
    discard: async (handle) => { parts.delete(handle); },
    cleanStale: async () => { parts.clear(); },
    listOut: async () => [...out].map(([name, f]) => ({ name, size: f.data.length, at: f.at })),
    readOut: async (name, offset, length) => {
      log.push(['readOut', name]);
      const f = out.get(name);
      if (!f) throw new Error('no such file');
      return { data: f.data.slice(offset, offset + length), size: f.data.length };
    },
  };
}
