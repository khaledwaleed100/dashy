// Files both ways, as offers: nothing is written or read until the other side says yes. This module owns every
// offer's state; the phone and the window only ask. It deals in sanitised NAMES and opaque handles: the FileStore
// owns every path. Only the sentences in XFER_MSG ever leave here as errors (they hold no paths).
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { basename } from 'node:path';
import { sanitizeName, uniqueName } from './fileNames.ts';
import type { ServerMsg } from './protocol.ts';
import { stamp } from './log.ts';

export const XFER_MSG = {
  unknown: "That transfer isn't running any more.",
  order: 'That file got out of order. Try again.',
  part: "That part of the file isn't valid.",
  list: "That list of files isn't valid.",
  name: "That name isn't allowed.",
  room: "Your laptop doesn't have enough free space for that.",
  phoneRoom: "Your phone doesn't have enough free space for that.",
  many: 'Too many transfers are waiting. Finish or cancel one first.',
  changed: 'That file changed while it was being sent.',
  save: "The laptop couldn't save that file.",
  folder: "The folder for received files isn't there. Pick another in Settings on the laptop.",
  lost: 'The connection was gone for too long.',
  notYet: 'Nobody has said yes to that yet.',
} as const;
// The "To phone" folder (file.list / file.read), and what an old phone app is told.
export const MSG = {
  update: 'Update Rabtix on your phone to send files.',
  chunk: "That part of the file isn't valid.",
  notOut: "That file isn't in the To phone folder any more.",
  folder: "Couldn't read the To phone folder.",
} as const;

export type Room = { drive: string; folder: string; free: number };
export type UiRoom = Room;
export type XferState = 'asking' | 'running' | 'done' | 'declined' | 'cancelled' | 'expired' | 'failed';
export type UiTransfer = {
  id: string; dir: 'in' | 'out'; // in: phone to laptop
  phone: string; // name, '' until one has answered
  state: XferState | 'waiting'; // waiting: running, no connection
  files: { name: string; size: number }[]; count: number; // files: the first 8
  total: number; done: number; // bytes
  rate: number | null; left: number | null; // bytes a second over the last 5 s; seconds; null until 2 s are known
  secondsLeft?: number; // asking
  error?: string;
};
export type OutFile = { name: string; size: number; at: number };
export type FileStore = {
  freeBytes(): Promise<number>;
  createPart(name: string): Promise<{ handle: string }>;
  append(handle: string, bytes: Uint8Array): Promise<void>;
  finalize(handle: string, finalName: string): Promise<void>; // atomic, never overwrites (throws instead)
  exists(name: string, handle?: string): Promise<boolean>; // handle: in the folder that part is in
  discard(handle: string): Promise<void>;
  cleanStale(): Promise<void>;
  setDir(dir: string, own: boolean): Promise<void>; // own: false = the user's folder, never created again when missing
  room(): Promise<Room>;
  listOut(): Promise<OutFile[]>;
  readOut(name: string, offset: number, length: number): Promise<{ data: Uint8Array; size: number }>;
};
export type OutSource = { name: string; size: number; read(offset: number, length: number): Promise<Uint8Array>; close(): Promise<void> };

export const MAX_CHUNK = 262_144, MAX_FILES = 100, MAX_PER_DEVICE = 4, MAX_OPEN = 8, MAX_LIST = 200;
export const ASK_MS = 120_000, IDLE_MS = 600_000;
const KEEP_MS = 600_000, MAX_FINAL = 100, SHOWN = 20;
const SPARE = 268_435_456, FLOOR = 52_428_800, RECHECK = 67_108_864;
const MAX_B64 = 4 * Math.ceil(MAX_CHUNK / 3);
const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const OFFER_ID = /^[0-9a-f]{24}$/;
const KNOWN = new Set<string>(Object.values(XFER_MSG));
const isSize = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const err = (m: string) => new Error(m);
const cut = (s: string, n: number) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');

/** An ordinary file on the laptop that the user picked. It fails when the file is no longer the one that was picked. */
export async function fileSource(path: string): Promise<OutSource> {
  const first = await fs.stat(path);
  if (!first.isFile()) throw err(XFER_MSG.changed);
  const same = (s: { size: number; mtimeMs: number; isFile(): boolean }) => s.isFile() && s.size === first.size && s.mtimeMs === first.mtimeMs;
  return {
    name: basename(path), size: first.size,
    async read(offset, length) {
      let fh: fs.FileHandle | undefined;
      try {
        fh = await fs.open(path, 'r');
        if (!same(await fh.stat())) throw err(XFER_MSG.changed);
        const buf = Buffer.alloc(Math.max(0, Math.min(length, first.size - offset)));
        for (let got = 0; got < buf.length;) {
          const { bytesRead } = await fh.read(buf, got, buf.length - got, offset + got);
          if (!bytesRead) throw err(XFER_MSG.changed);
          got += bytesRead;
        }
        return buf;
      } catch { throw err(XFER_MSG.changed); } finally { await fh?.close(); }
    },
    close: async () => {},
  };
}

type File = { name: string; size: number; received: number; saved?: string; got?: boolean; handle?: string; source?: OutSource };
type Offer = {
  id: string; dir: 'in' | 'out'; device: string; phone: string; state: XferState; error?: string; // device '' = nobody has said yes
  files: File[]; total: number; read: number; // read: bytes the phone says it has (out)
  askUntil: number; last: number; finalAt: number; checked: number; hidden: boolean;
  tail: Promise<unknown>; checking: Promise<void>; samples: [number, number][];
};

export function createXfer(o: { store: FileStore; room(): Promise<Room>; push(device: string, m: ServerMsg): void; announce(m: ServerMsg): void; now?: () => number; askMs?: number; idleMs?: number; storeTimeoutMs?: number }) {
  const { store, now = Date.now, askMs = ASK_MS, idleMs = IDLE_MS, storeTimeoutMs = 20_000 } = o;
  const offers = new Map<string, Offer>(); // oldest first
  const gone = new Set<string>(); // devices with no connection
  const changed: ((t: UiTransfer) => void)[] = [];
  const saved: ((e: { names: string[]; phone: string }) => void)[] = [];
  const quiet = (p: Promise<unknown>) => p.then(() => undefined, () => undefined);
  const log = (e: unknown) => console.warn(`${stamp()} transfer: ${(e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? 'error'}`); // never the message: it can hold a file name

  const isFinal = (f: Offer) => f.state !== 'asking' && f.state !== 'running';
  const open = () => [...offers.values()].filter((f) => !isFinal(f));
  const done = (f: Offer) => (f.dir === 'in' ? f.files.reduce((n, x) => n + x.received, 0) : f.state === 'done' ? f.total : Math.max(f.read, f.files.reduce((n, x) => n + (x.got ? x.size : 0), 0)));
  const coming = (but?: Offer) => [...offers.values()].reduce((n, f) => (f !== but && f.dir === 'in' && f.state === 'running' ? n + f.total - done(f) : n), 0);

  const view = (f: Offer): UiTransfer => {
    const t = now(), d = done(f);
    while (f.samples.length > 1 && f.samples[1][0] <= t - 5000) f.samples.shift();
    const base = f.samples[0];
    const rate = f.state === 'running' && base && t - base[0] >= 2000 ? Math.round((d - base[1]) / (t - base[0]) * 1000) : null;
    return {
      id: f.id, dir: f.dir, phone: f.phone, state: f.state === 'running' && gone.has(f.device) ? 'waiting' : f.state,
      files: f.files.slice(0, 8).map((x) => ({ name: x.saved ?? x.name, size: x.size })), count: f.files.length, total: f.total, done: d,
      rate, left: rate && rate > 0 ? Math.ceil((f.total - d) / rate) : null,
      ...(f.state === 'asking' ? { secondsLeft: Math.max(0, Math.ceil((f.askUntil - t) / 1000)) } : {}),
      ...(f.error ? { error: f.error } : {}),
    };
  };
  const tell = (f: Offer) => { for (const fn of changed) { try { fn(view(f)); } catch (e) { log(e); } } };
  const progress = (f: Offer) => {
    const t = now();
    f.last = t;
    const prev = f.samples.at(-1);
    if (!prev || t - prev[0] >= 200) f.samples.push([t, done(f)]);
    tell(f);
  };
  const offerMsg = (f: Offer): ServerMsg => ({ type: 'offer', offerId: f.id, count: f.files.length, total: f.total, files: f.files.slice(0, 8).map((x) => ({ name: cut(x.name, 80), size: x.size })), secondsLeft: Math.max(0, Math.ceil((f.askUntil - now()) / 1000)) });
  const stateMsg = (f: Offer): ServerMsg => ({ type: 'xfer', offerId: f.id, state: f.state, ...(f.error ? { error: f.error } : {}) });

  // Unfinished parts and open sources of an offer that is over; files already saved stay.
  const clean = async (f: Offer): Promise<void> => {
    for (const x of f.files) {
      const h = x.handle;
      x.handle = undefined;
      if (h !== undefined) await quiet(Promise.resolve().then(() => store.discard(h)));
      const s = x.source;
      x.source = undefined;
      if (s) await quiet(Promise.resolve().then(() => s.close()));
    }
  };
  // The one place a state changes.
  const move = (f: Offer, state: XferState, error?: string): Promise<void> => {
    const was = f.state;
    if (isFinal(f)) return Promise.resolve();
    f.state = state; f.error = error; f.last = now();
    if (state === 'running') f.samples = [[now(), done(f)]];
    if (f.device) o.push(f.device, stateMsg(f));
    if (f.dir === 'out' && was === 'asking') o.announce({ type: 'offerEnd', offerId: f.id });
    if (!isFinal(f)) { tell(f); return Promise.resolve(); }
    f.finalAt = now();
    const cleaned = f.tail.then(() => clean(f)); // after the write that is in flight
    f.tail = quiet(cleaned);
    tell(f);
    if (state === 'done' && f.dir === 'in') for (const fn of saved) { try { fn({ names: f.files.map((x) => x.saved!), phone: f.phone }); } catch (e) { log(e); } }
    prune();
    return cleaned;
  };
  const prune = () => {
    const t = now(), finals = [...offers.values()].filter(isFinal);
    finals.forEach((f, i) => { if (finals.length - i > MAX_FINAL || (t - f.finalAt > KEEP_MS && (f.hidden || finals.length - i > SHOWN))) offers.delete(f.id); });
  };
  const expire = () => {
    const t = now();
    for (const f of open()) {
      if (f.state === 'asking') { if (t >= f.askUntil) void move(f, 'expired'); }
      else if (t - f.last >= idleMs) {
        f.tail = Promise.resolve(); // a store call that never settles must not keep the part
        void move(f, 'failed', XFER_MSG.lost);
      }
    }
    prune();
  };
  const timer = setInterval(expire, 1000);
  timer.unref();

  // An offer as one device sees it: another device's, or one forgotten, behaves as unknown.
  const find = (device: string, id: unknown): Offer | undefined => {
    const f = typeof id === 'string' ? offers.get(id) : undefined;
    return f && f.device === device && !(isFinal(f) && now() - f.finalAt > KEEP_MS) ? f : undefined;
  };
  const mine = (device: string, id: unknown, dir?: 'in' | 'out'): Offer => {
    const f = find(device, id);
    if (!f || (dir && f.dir !== dir)) throw err(XFER_MSG.unknown);
    return f;
  };
  const fileOf = (f: Offer, n: unknown): File => {
    if (!isSize(n) || n >= f.files.length) throw err(XFER_MSG.part);
    return f.files[n];
  };
  const mustRun = (f: Offer) => {
    if (f.state === 'asking') throw err(XFER_MSG.notYet);
    if (f.state !== 'running') throw err(f.error ?? XFER_MSG.unknown);
  };
  // Everything that touches one offer's files runs one after another, in the order it came.
  const run = <T>(f: Offer, fn: () => Promise<T>): Promise<T> => {
    const p = f.tail.then(fn);
    f.tail = quiet(p);
    return p;
  };
  // A store call: never longer than storeTimeoutMs, and its own error text never goes further.
  const call = <T>(fn: () => Promise<T>, late?: (v: T) => void): Promise<T> => new Promise<T>((res, rej) => {
    let over = false;
    const bad = (e: unknown) => { if (over) return; over = true; clearTimeout(h); if (!KNOWN.has((e as Error)?.message)) log(e); rej(err(KNOWN.has((e as Error)?.message) ? (e as Error).message : XFER_MSG.save)); };
    const h = setTimeout(() => bad(err(XFER_MSG.save)), storeTimeoutMs);
    Promise.resolve().then(fn).then((v) => { if (over) return late?.(v); over = true; clearTimeout(h); res(v); }, bad);
  });
  const freeNow = async (): Promise<number> => (await call(() => o.room())).free;
  const fail = async (f: Offer, message: string): Promise<never> => {
    f.tail = Promise.resolve(); // called from inside this offer's own queue: clean now, not after ourselves
    await move(f, 'failed', message);
    throw err(message);
  };

  // Room checks that reserve space run one at a time, so two offers never count the same free bytes.
  let gate: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(fn: () => Promise<T>): Promise<T> => { const p = gate.then(fn); gate = quiet(p); return p; };

  const limit = (device: string) => {
    const all = open();
    if (all.length >= MAX_OPEN || (device && all.filter((f) => f.device === device).length >= MAX_PER_DEVICE)) throw err(XFER_MSG.many);
  };
  const blank = (id: string, dir: 'in' | 'out', device: string, phone: string, files: File[], total: number): Offer =>
    ({ id, dir, device, phone, state: 'asking', files, total, read: 0, askUntil: now() + askMs, last: now(), finalAt: 0, checked: 0, hidden: false, tail: Promise.resolve(), checking: Promise.resolve(), samples: [] });

  const offerIn = async (device: string, phone: string, id: unknown, list: unknown): Promise<{ state: XferState; room: Room }> => {
    if (typeof id !== 'string' || !OFFER_ID.test(id)) throw err(XFER_MSG.unknown);
    const had = offers.get(id);
    if (had) {
      if (had.device !== device || had.dir !== 'in') throw err(XFER_MSG.unknown);
      await had.checking;
      return { state: had.state, room: await call(() => o.room()) };
    }
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_FILES) throw err(XFER_MSG.list);
    let total = 0;
    const files: File[] = list.map((x: any) => {
      if (!x || typeof x !== 'object' || !isSize(x.size) || !isSize(total + x.size)) throw err(XFER_MSG.list);
      const name = sanitizeName(x.name);
      if (name === null) throw err(XFER_MSG.name);
      total += x.size;
      return { name, size: x.size, received: 0 };
    });
    limit(device);
    const f = blank(id, 'in', device, phone, files, total);
    offers.set(id, f); // takes the place before any await
    let room: Room | undefined;
    f.checking = (async () => {
      room = await call(() => o.room());
      if (room.free < total + coming() + SPARE) throw err(XFER_MSG.room);
    })();
    try { await f.checking; } catch (e) { offers.delete(id); throw e; }
    tell(f);
    return { state: f.state, room: room! };
  };

  // The laptop's own yes or no (from the window) to what a phone offered.
  const answerIn = (f: Offer, accept: boolean): Promise<void> => oneAtATime(async () => {
    await f.checking;
    if (f.state !== 'asking') return;
    if (!accept) return move(f, 'declined');
    const free = await freeNow();
    if (f.state !== 'asking') return;
    if (free < f.total + coming() + SPARE) { await move(f, 'failed', XFER_MSG.room); throw err(XFER_MSG.room); }
    await move(f, 'running');
  });

  // The phone's yes or no to what the laptop offered. The first answer counts.
  const answerOut = async (device: string, phone: string, id: unknown, accept: unknown, noRoom: unknown): Promise<unknown> => {
    const f = typeof id === 'string' ? offers.get(id) : undefined;
    const yes = () => ({ files: f!.files.map((x) => ({ name: x.name, size: x.size })) });
    if (!f || f.dir !== 'out') throw err(XFER_MSG.unknown);
    if (f.device === device && now() - f.last <= KEEP_MS) {
      if (accept === true && (f.state === 'running' || f.state === 'done')) return yes();
      if (accept !== true && isFinal(f)) return {};
    }
    if (f.state !== 'asking' || now() >= f.askUntil) throw err(XFER_MSG.unknown);
    if (accept === true) limit(device);
    f.device = device; f.phone = phone;
    if (accept !== true) { await move(f, noRoom === true ? 'failed' : 'declined', noRoom === true ? XFER_MSG.phoneRoom : undefined); return {}; }
    await move(f, 'running');
    return yes();
  };

  const chunk = (f: Offer, a: any) => run(f, async () => {
    mustRun(f);
    const x = fileOf(f, a.file);
    if (f.files.findIndex((y) => y.saved === undefined) !== a.file) throw err(XFER_MSG.order); // one after another
    if (a.offset !== x.received) throw err(XFER_MSG.order);
    const data = a.data;
    if (typeof data !== 'string' || !data || data.length > MAX_B64 || !B64.test(data)) throw err(XFER_MSG.part);
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > MAX_CHUNK || x.received + bytes.length > x.size) throw err(XFER_MSG.part);
    try {
      x.handle ??= (await call(() => store.createPart(x.name), (r) => void quiet(store.discard(r.handle)))).handle;
      if (f.state !== 'running') throw err(XFER_MSG.unknown);
      await call(() => store.append(x.handle!, bytes));
    } catch (e) {
      if (f.state !== 'running') { await clean(f); throw err(XFER_MSG.unknown); }
      // a failed write may have left half a chunk: this offer cannot be trusted
      let message = (e as Error).message;
      if (message === XFER_MSG.save && await freeNow().then((free) => free < f.total - done(f) + FLOOR, () => false)) message = XFER_MSG.room;
      return fail(f, message);
    }
    if (f.state !== 'running') { await clean(f); throw err(XFER_MSG.unknown); } // cancelled while writing
    x.received += bytes.length;
    progress(f);
    const d = done(f);
    if (d - f.checked >= RECHECK) {
      f.checked = d - (d % RECHECK);
      const free = await freeNow().catch((e) => fail(f, (e as Error).message));
      if (free < coming() + FLOOR) await fail(f, XFER_MSG.room);
    }
    return { received: x.received };
  });

  const end = (f: Offer, n: unknown) => run(f, async () => {
    const x = fileOf(f, n);
    if (x.saved !== undefined) return { name: x.saved };
    mustRun(f);
    if (f.files.findIndex((y) => y.saved === undefined) !== n || x.received !== x.size) throw err(XFER_MSG.order);
    try {
      x.handle ??= (await call(() => store.createPart(x.name), (r) => void quiet(store.discard(r.handle)))).handle; // an empty file
      const handle = x.handle;
      const taken = new Set<string>();
      let races = 0; // only lost renames count; names found taken just move on
      for (;;) {
        const name = uniqueName(x.name, (c) => taken.has(c));
        if (await call(() => store.exists(name, handle))) { taken.add(name); continue; }
        if (f.state !== 'running') throw err(XFER_MSG.unknown);
        try { await call(() => store.finalize(handle, name)); } catch (e) {
          if (races++ < 20 && await call(() => store.exists(name, handle))) { taken.add(name); continue; }
          throw e;
        }
        x.saved = name; x.handle = undefined;
        break;
      }
    } catch (e) {
      if (f.state !== 'running') throw err(XFER_MSG.unknown);
      return fail(f, (e as Error).message);
    }
    progress(f);
    if (f.files.every((y) => y.saved !== undefined)) void move(f, 'done'); // not awaited: its clean-up queues behind this very step
    return { name: x.saved! };
  });

  const read = (f: Offer, a: any) => run(f, async () => {
    mustRun(f);
    const x = fileOf(f, a.file), { offset, length, saved: has } = a;
    if (!isSize(offset) || offset > x.size || !isSize(length) || length < 1 || length > MAX_CHUNK || !isSize(has) || has > f.total) throw err(XFER_MSG.part);
    let data: Uint8Array;
    try { data = await call(() => x.source!.read(offset, Math.min(length, x.size - offset))); } catch { return fail(f, XFER_MSG.changed); }
    mustRun(f);
    f.read = Math.max(f.read, has);
    progress(f);
    return { data: Buffer.from(data).toString('base64'), size: x.size, eof: offset + data.length >= x.size };
  });

  const got = (f: Offer, n: unknown) => run(f, async () => {
    const x = fileOf(f, n);
    if (x.got) return {};
    mustRun(f);
    x.got = true;
    progress(f);
    if (f.files.every((y) => y.got)) void move(f, 'done');
    return {};
  });

  return {
    // The commands of a phone's "files" connection. Whatever must happen in order is queued before the first await.
    async handle(device: string, phone: string, cmd: string, args?: object): Promise<unknown> {
      expire();
      const a = (args ?? {}) as any;
      switch (cmd) {
        case 'xfer.offer': return offerIn(device, phone, a.offerId, a.files);
        case 'xfer.answer': return answerOut(device, phone, a.offerId, a.accept, a.noRoom);
        case 'xfer.state': {
          const f = find(device, a.offerId);
          if (!f) return null;
          return run(f, async () => ({ state: f.state, ...(f.error ? { error: f.error } : {}), files: f.files.map((x) => ({ received: f.dir === 'in' ? x.received : x.got ? x.size : 0, ...(x.saved !== undefined ? { name: x.saved } : {}) })) }));
        }
        case 'xfer.chunk': { const f = mine(device, a.offerId, 'in'); f.last = now(); return chunk(f, a); }
        case 'xfer.end': { const f = mine(device, a.offerId, 'in'); f.last = now(); return end(f, a.file); }
        case 'xfer.read': { const f = mine(device, a.offerId, 'out'); f.last = now(); return read(f, a); }
        case 'xfer.got': { const f = mine(device, a.offerId, 'out'); f.last = now(); return got(f, a.file); }
        case 'xfer.cancel': {
          const f = find(device, a.offerId);
          if (f) await (a.reason === 'no-room' && f.dir === 'out' ? move(f, 'failed', XFER_MSG.phoneRoom) : move(f, a.reason === 'failed' || a.reason === 'no-room' ? 'failed' : 'cancelled'));
          return {};
        }
        default: throw err(XFER_MSG.unknown);
      }
    },
    connected(device: string, on: boolean): void {
      if (on) gone.delete(device); else gone.add(device);
      for (const f of open()) if (f.device === device) tell(f);
    },
    pending(): ServerMsg[] { return open().filter((f) => f.dir === 'out' && f.state === 'asking' && now() < f.askUntil).map(offerMsg); },
    offerOut(sources: OutSource[]): { id: string } {
      expire();
      try {
        let total = 0;
        if (sources.length < 1 || sources.length > MAX_FILES) throw err(XFER_MSG.list);
        const files: File[] = sources.map((s) => {
          if (!isSize(s.size) || !isSize(total + s.size)) throw err(XFER_MSG.list);
          total += s.size;
          return { name: sanitizeName(s.name) ?? 'file', size: s.size, received: 0, source: s };
        });
        limit('');
        const f = blank(randomBytes(12).toString('hex'), 'out', '', '', files, total);
        offers.set(f.id, f);
        o.announce(offerMsg(f));
        tell(f);
        return { id: f.id };
      } catch (e) {
        for (const s of sources) void quiet(Promise.resolve().then(() => s.close()));
        throw e;
      }
    },
    async answer(id: string, accept: boolean): Promise<void> {
      expire();
      const f = offers.get(id);
      if (!f || f.dir !== 'in' || isFinal(f)) throw err(XFER_MSG.unknown);
      return answerIn(f, accept);
    },
    cancel(id: string): Promise<void> {
      const f = offers.get(id);
      return f ? move(f, 'cancelled') : Promise.resolve();
    },
    clear(): void { for (const f of offers.values()) if (isFinal(f)) f.hidden = true; },
    list(): UiTransfer[] { return [...offers.values()].filter((f) => !f.hidden).reverse().slice(0, SHOWN).map(view); },
    busyIn(): boolean { return open().some((f) => f.dir === 'in'); },
    onChange(fn: (t: UiTransfer) => void): void { changed.push(fn); },
    onSaved(fn: (e: { names: string[]; phone: string }) => void): void { saved.push(fn); },
    expire,
    async close(): Promise<void> {
      clearInterval(timer);
      await Promise.all(open().map((f) => move(f, 'cancelled')));
    },
  };
}
export type Xfer = ReturnType<typeof createXfer>;

// The laptop's "To phone" folder: putting a file there counts as picking it.
export function createToPhone(store: Pick<FileStore, 'listOut' | 'readOut'>) {
  const all = async () => { try { return await store.listOut(); } catch { throw err(MSG.folder); } };
  return {
    async list(): Promise<OutFile[]> {
      return (await all()).map((f) => ({ name: f.name, size: f.size, at: f.at })).sort((x, y) => y.at - x.at).slice(0, MAX_LIST);
    },
    async read(a: { name: unknown; offset: unknown; length: unknown }): Promise<{ data: string; size: number; eof: boolean }> {
      const { name, offset, length } = a;
      if (typeof name !== 'string') throw err(MSG.notOut);
      if (!isSize(offset) || !isSize(length) || length < 1) throw err(MSG.chunk);
      const listed = (await all()).find((f) => f.name === name); // never join user text: use the listed entry
      if (!listed) throw err(MSG.notOut);
      const len = Math.min(length, MAX_CHUNK);
      let r: { data: Uint8Array; size: number };
      try { r = await store.readOut(listed.name, offset, len); } catch { throw err(MSG.notOut); }
      return { data: Buffer.from(r.data).toString('base64'), size: r.size, eof: offset + len >= r.size };
    },
  };
}
export type ToPhone = ReturnType<typeof createToPhone>;

// In-memory stand-in for tests and non-Windows development. `parts` is keyed by handle.
export function memoryFileStore(opts: { free?: number } = {}): FileStore & {
  files: Map<string, Uint8Array>;
  parts: Map<string, Uint8Array>;
  out: Map<string, { data: Uint8Array; at: number }>;
  putOut(name: string, data: Uint8Array, at?: number): void;
  log: unknown[][];
} {
  const files = new Map<string, Uint8Array>(), out = new Map<string, { data: Uint8Array; at: number }>();
  const parts = new Map<string, Uint8Array>(), chunks = new Map<string, Uint8Array[]>();
  const log: unknown[][] = [];
  let n = 0, tick = 0, folder = 'Downloads\\Rabtix';
  const free = async () => opts.free ?? 1e15;
  return {
    files, parts, out, log,
    putOut(name, data, at = ++tick) { out.set(name, { data, at }); },
    freeBytes: free,
    createPart: async (name) => { log.push(['createPart', name]); const handle = `${name}.${++n}.part`; parts.set(handle, new Uint8Array(0)); chunks.set(handle, []); return { handle }; },
    append: async (handle, bytes) => {
      if (!parts.has(handle)) throw new Error('no such part');
      chunks.get(handle)!.push(bytes.slice()); // joined at the end: big test files stay quick
    },
    finalize: async (handle, finalName) => {
      log.push(['finalize', finalName]);
      if (!parts.has(handle)) throw new Error('no such part');
      if (files.has(finalName)) throw new Error('exists');
      files.set(finalName, Buffer.concat(chunks.get(handle)!)); parts.delete(handle); chunks.delete(handle);
    },
    exists: async (name) => { log.push(['exists', name]); return files.has(name); },
    discard: async (handle) => { parts.delete(handle); chunks.delete(handle); },
    cleanStale: async () => { parts.clear(); chunks.clear(); },
    setDir: async (dir) => { folder = dir; },
    room: async () => ({ drive: 'C:', folder, free: await free() }),
    listOut: async () => [...out].map(([name, f]) => ({ name, size: f.data.length, at: f.at })),
    readOut: async (name, offset, length) => {
      log.push(['readOut', name]);
      const f = out.get(name);
      if (!f) throw new Error('no such file');
      return { data: f.data.slice(offset, offset + length), size: f.data.length };
    },
  };
}
