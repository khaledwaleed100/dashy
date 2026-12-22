import { fromBase64, toBase64 } from './bytes';

// The phone's side of "Send files". Pure logic over a `Sender`, so it is tested with a fake laptop.
// Rules: one chunk in flight per file, at most `maxParallel` files at once, and after anything
// goes wrong we ask the LAPTOP how much it has (file.status) and continue from there.

export type Sender = {
  send(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  online(): boolean;
  whenOnline(): Promise<void>;
};

export type UploadState = 'queued' | 'sending' | 'waiting' | 'done' | 'failed' | 'cancelled';
export type Upload = { id: number; name: string; size: number; sent: number; state: UploadState; error?: string; savedAs?: string };
export type DownloadState = 'reading' | 'waiting' | 'done' | 'failed' | 'cancelled';
export type Download = { name: string; size: number; got: number; state: DownloadState; error?: string };

export const CHUNK = 262_144;
export const MAX_SEND = 2_147_483_648;
export const MAX_SAVE = 209_715_200;
export const GONE = "That transfer isn't running any more.";
export const MSG = {
  empty: 'That file is empty.',
  large: 'That file is too large to send (2 GB limit).',
  read: "Couldn't read that file.",
  odd: 'The laptop gave an odd answer.',
  unsure: "Couldn't confirm that the file arrived. Check the laptop's Dashy folder.",
  tooBig: 'That file is too big to save on the phone (200 MB limit).',
  changed: 'That file changed while saving it.',
  cantSave: "Couldn't save that file.",
  badPart: "That part of the file isn't valid.",
  incomplete: "That file didn't arrive completely.",
} as const;

const defaultBackoff = (n: number) => Math.min(500 * 2 ** (n - 1), 4000);
const msgOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.');
const isFinal = (s: string) => s === 'done' || s === 'failed' || s === 'cancelled';

class Stop extends Error {}
type Cancel = { promise: Promise<never>; trigger(): void };
function makeCancel(): Cancel {
  let trigger!: () => void;
  const promise = new Promise<never>((_, rej) => { trigger = () => rej(new Stop()); });
  promise.catch(() => undefined); // never an unhandled rejection
  return { promise, trigger };
}
// Waits for p, but gives up (throws Stop) the moment c fires.
const raced = <T>(p: Promise<T>, c: Cancel): Promise<T> => Promise.race([p, c.promise]);
const sleep = (ms: number, c: Cancel): Promise<void> => {
  let t: ReturnType<typeof setTimeout>;
  const p = new Promise<void>((r) => { t = setTimeout(r, ms); });
  return raced(p, c).finally(() => clearTimeout(t)); // a cancelled wait leaves no timer behind
};

// ---------------------------------------------------------------- uploads

type Job = {
  u: Upload; file: File | Blob; fileId: string | null; cancelled: boolean; running: boolean;
  restarted: boolean; fails: number; c: Cancel; cancelSent: boolean;
};

export function createUploader(o: {
  sender: Sender;
  read: (file: File | Blob, start: number, end: number) => Promise<Uint8Array>;
  chunk?: number; maxParallel?: number; resumeTries?: number;
  backoff?: (n: number) => number;
  onChange: (u: Upload[]) => void;
}) {
  const { sender, read, onChange } = o;
  const chunk = o.chunk ?? CHUNK, maxParallel = o.maxParallel ?? 2, tries = o.resumeTries ?? 3, backoff = o.backoff ?? defaultBackoff;
  let jobs: Job[] = [];
  let nextId = 1;

  const list = (): Upload[] => jobs.map((j) => ({ ...j.u }));
  const emit = () => onChange(list());
  const check = (j: Job) => { if (j.cancelled) throw new Stop(); };

  function setFinal(j: Job, state: 'failed' | 'done', text?: string): void {
    j.u.state = state;
    if (state === 'failed') j.u.error = text; else delete j.u.error;
    emit();
  }
  // Fail the row (and free the laptop's slot, best effort), then unwind the loop.
  function fail(j: Job, text: string): never {
    const id = j.fileId;
    j.fileId = null;
    setFinal(j, 'failed', text);
    if (id && sender.online()) sender.send('file.cancel', { fileId: id }).catch(() => undefined);
    throw new Stop();
  }
  function sendCancel(j: Job, id: string): void {
    if (j.cancelSent) return;
    j.cancelSent = true;
    sender.send('file.cancel', { fileId: id }).then((r) => {
      const x = r as { saved?: boolean; name?: string } | null;
      if (x?.saved === true && j.cancelled && jobs.includes(j)) {
        j.u.state = 'done'; j.u.savedAs = typeof x.name === 'string' ? x.name : undefined; delete j.u.error; emit();
      }
    }, () => undefined);
  }

  // After an error that is not a lost link: count it, give up after `tries`, otherwise pause a moment.
  async function stumble(j: Job, text: string): Promise<void> {
    if (!sender.online()) return; // the loop waits for the link, then asks status
    j.fails++;
    if (j.fails >= tries) fail(j, text);
    const ms = backoff(j.fails);
    if (ms > 0) await sleep(ms, j.c);
  }
  function restartOrFail(j: Job): void {
    if (j.restarted) fail(j, GONE);
    j.restarted = true; j.fileId = null; j.u.sent = 0; j.fails = 0; emit();
  }

  // Ask the laptop how much it has; continue from that, never from our own counter.
  async function resync(j: Job, afterEnd = false): Promise<void> {
    for (;;) {
      check(j);
      if (!sender.online()) return;
      let s: { received?: unknown } | null;
      try { s = (await raced(sender.send('file.status', { fileId: j.fileId }), j.c)) as { received?: unknown } | null; }
      catch (e) {
        if (e instanceof Stop) throw e;
        await stumble(j, msgOf(e));
        if (!sender.online()) return;
        continue;
      }
      check(j);
      if (s === null || s === undefined) { if (afterEnd) fail(j, MSG.unsure); restartOrFail(j); return; }
      const r = s.received;
      if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > j.u.size) fail(j, MSG.odd);
      j.u.sent = r; emit();
      return;
    }
  }

  async function begin(j: Job): Promise<void> {
    const p = sender.send('file.begin', { name: j.u.name, size: j.u.size });
    let r: { fileId?: unknown; received?: unknown };
    try { r = (await raced(p, j.c)) as typeof r; }
    catch (e) {
      if (e instanceof Stop) { // cancelled while asking: the laptop may still open it, so close it
        p.then((x) => { const id = (x as { fileId?: unknown } | null)?.fileId; if (typeof id === 'string') sendCancel(j, id); }, () => undefined);
        throw e;
      }
      if (!sender.online()) return;
      return fail(j, msgOf(e));
    }
    if (!r || typeof r.fileId !== 'string') fail(j, MSG.odd);
    j.fileId = r.fileId;
    j.u.sent = typeof r.received === 'number' && r.received >= 0 && r.received < j.u.size ? r.received : 0;
    emit();
  }

  async function sendChunk(j: Job): Promise<void> {
    const start = j.u.sent, end = Math.min(start + chunk, j.u.size);
    let bytes: Uint8Array;
    try { bytes = await raced(read(j.file, start, end), j.c); }
    catch (e) { if (e instanceof Stop) throw e; return fail(j, MSG.read); }
    check(j);
    let r: { received?: unknown } | null;
    try { r = (await raced(sender.send('file.chunk', { fileId: j.fileId, offset: start, data: toBase64(bytes) }), j.c)) as typeof r; }
    catch (e) {
      if (e instanceof Stop) throw e;
      const text = msgOf(e);
      if (text === GONE) { restartOrFail(j); return; }
      await stumble(j, text);
      if (j.fileId && sender.online()) await resync(j);
      return;
    }
    check(j);
    const rec = r?.received;
    if (typeof rec !== 'number' || !Number.isInteger(rec) || rec <= start || rec > j.u.size) {
      await stumble(j, MSG.odd);
      if (j.fileId && sender.online()) await resync(j);
      return;
    }
    j.fails = 0; j.u.sent = rec; emit();
  }

  async function finish(j: Job): Promise<boolean> {
    try {
      const r = (await raced(sender.send('file.end', { fileId: j.fileId }), j.c)) as { name?: unknown } | null;
      check(j);
      j.fileId = null;
      j.u.savedAs = typeof r?.name === 'string' ? r.name : j.u.name;
      setFinal(j, 'done');
      return true;
    } catch (e) {
      if (e instanceof Stop) throw e;
      const text = msgOf(e);
      if (text === MSG.incomplete) fail(j, text);
      if (text === GONE) fail(j, MSG.unsure);
      await stumble(j, text);
      if (j.fileId && sender.online()) await resync(j, true);
      return false;
    }
  }

  // Waits while the link is down. True when it had to wait (the caller then asks the laptop where it is).
  async function gate(j: Job): Promise<boolean> {
    if (sender.online()) return false;
    j.u.state = 'waiting'; emit();
    await raced(sender.whenOnline(), j.c);
    check(j);
    j.u.state = 'sending'; emit();
    return true;
  }

  async function run(j: Job): Promise<void> {
    j.u.state = 'sending'; emit();
    try {
      for (;;) {
        check(j);
        if ((await gate(j)) && j.fileId) await resync(j);
        if (!sender.online()) continue;
        if (!j.fileId) await begin(j);
        else if (j.u.sent < j.u.size) await sendChunk(j);
        else if (await finish(j)) return;
      }
    } catch (e) {
      if (!(e instanceof Stop)) { try { fail(j, MSG.odd); } catch { /* already unwound */ } }
    } finally {
      j.running = false;
      if (j.cancelled && j.fileId) sendCancel(j, j.fileId);
      pump();
    }
  }

  function pump(): void {
    let running = jobs.filter((j) => j.running).length;
    for (const j of jobs) {
      if (running >= maxParallel) break;
      if (j.u.state === 'queued' && !j.running && !j.cancelled) { j.running = true; running++; void run(j); }
    }
  }

  return {
    add(files: File[]): void {
      if (!files.length) return;
      for (const f of files) {
        const u: Upload = { id: nextId++, name: f.name, size: f.size, sent: 0, state: 'queued' };
        const j: Job = { u, file: f, fileId: null, cancelled: false, running: false, restarted: false, fails: 0, c: makeCancel(), cancelSent: false };
        jobs.push(j);
        if (!(f.size > 0)) { u.state = 'failed'; u.error = MSG.empty; }
        else if (f.size > MAX_SEND) { u.state = 'failed'; u.error = MSG.large; }
      }
      emit();
      pump();
    },
    cancel(id: number): void {
      const j = jobs.find((x) => x.u.id === id);
      if (!j || isFinal(j.u.state)) return;
      j.cancelled = true; j.u.state = 'cancelled'; delete j.u.error;
      j.c.trigger();
      if (j.fileId) sendCancel(j, j.fileId);
      emit();
      pump();
    },
    retry(id: number): void {
      const j = jobs.find((x) => x.u.id === id);
      if (!j || j.u.state !== 'failed' || j.u.size <= 0 || j.u.size > MAX_SEND) return;
      j.fileId = null; j.restarted = false; j.fails = 0; j.u.sent = 0; j.u.state = 'queued'; delete j.u.error; j.c = makeCancel();
      emit();
      pump();
    },
    clearFinished(): void { jobs = jobs.filter((j) => !isFinal(j.u.state)); emit(); },
    /** Stop everything without talking to the laptop (the link is gone for good). */
    stopAll(): void {
      for (const j of jobs) if (!isFinal(j.u.state)) { j.cancelled = true; j.cancelSent = true; j.u.state = 'cancelled'; j.c.trigger(); }
      jobs = [];
      emit();
    },
    list,
  };
}

// ---------------------------------------------------------------- downloads

type DJob = { d: Download; cancelled: boolean; c: Cancel; chunks: Uint8Array[]; first: number | null };

export function createDownloader(o: {
  sender: Sender;
  save: (blob: Blob, name: string) => Promise<unknown>;
  chunk?: number; resumeTries?: number; backoff?: (n: number) => number;
  onChange: (d: Download[]) => void;
}) {
  const { sender, save, onChange } = o;
  const chunk = o.chunk ?? CHUNK, tries = o.resumeTries ?? 3, backoff = o.backoff ?? defaultBackoff;
  let jobs: DJob[] = [];

  const list = (): Download[] => jobs.map((j) => ({ ...j.d }));
  const emit = () => onChange(list());
  const check = (j: DJob) => { if (j.cancelled) throw new Stop(); };
  function fail(j: DJob, text: string): never { j.d.state = 'failed'; j.d.error = text; j.chunks = []; emit(); throw new Stop(); }

  async function run(j: DJob): Promise<void> {
    let fails = 0;
    try {
      for (;;) {
        check(j);
        if (!sender.online()) {
          j.d.state = 'waiting'; emit();
          await raced(sender.whenOnline(), j.c);
          check(j);
          j.d.state = 'reading'; emit();
          continue;
        }
        let r: { data?: unknown; size?: unknown; eof?: unknown } | null;
        try { r = (await raced(sender.send('file.read', { name: j.d.name, offset: j.d.got, length: chunk }), j.c)) as typeof r; }
        catch (e) {
          if (e instanceof Stop) throw e;
          if (!sender.online()) continue; // same offset again once the link is back
          const text = msgOf(e);
          if (text.includes('To phone folder')) fail(j, text);
          if (++fails >= tries) fail(j, text);
          const ms = backoff(fails);
          if (ms > 0) await sleep(ms, j.c);
          continue;
        }
        check(j);
        if (!r || typeof r.data !== 'string' || typeof r.size !== 'number' || !Number.isFinite(r.size)) fail(j, MSG.badPart);
        if (j.first === null) {
          if (r.size > MAX_SAVE) fail(j, MSG.tooBig);
          j.first = r.size; j.d.size = r.size;
        } else if (r.size !== j.first) fail(j, MSG.changed);
        let bytes: Uint8Array;
        try { bytes = fromBase64(r.data); } catch { return fail(j, MSG.badPart); }
        fails = 0;
        if (bytes.length > 0) { j.chunks.push(bytes); j.d.got += bytes.length; }
        if (j.d.got > j.first) fail(j, MSG.changed);
        emit();
        if (r.eof === true || j.d.got >= j.first) {
          if (j.d.got !== j.first) fail(j, MSG.changed);
          break;
        }
        if (bytes.length === 0) fail(j, MSG.badPart); // no progress and no end: never loop
      }
      const blob = new Blob(j.chunks as BlobPart[]);
      j.chunks = [];
      j.d.state = 'done'; emit();
      try { await save(blob, j.d.name); } catch { j.d.state = 'failed'; j.d.error = MSG.cantSave; emit(); }
    } catch (e) {
      if (!(e instanceof Stop)) { try { fail(j, MSG.cantSave); } catch { /* unwound */ } }
    }
  }

  return {
    start(name: string, size: number): void {
      const old = jobs.find((j) => j.d.name === name);
      if (old && !isFinal(old.d.state)) return;
      jobs = jobs.filter((j) => j !== old);
      const j: DJob = { d: { name, size, got: 0, state: 'reading' }, cancelled: false, c: makeCancel(), chunks: [], first: null };
      jobs.push(j);
      if (size > MAX_SAVE) { j.d.state = 'failed'; j.d.error = MSG.tooBig; emit(); return; }
      emit();
      void run(j);
    },
    cancel(name: string): void {
      const j = jobs.find((x) => x.d.name === name);
      if (!j || isFinal(j.d.state)) return;
      j.cancelled = true; j.d.state = 'cancelled'; delete j.d.error; j.chunks = []; j.c.trigger(); emit();
    },
    clearFinished(): void { jobs = jobs.filter((j) => !isFinal(j.d.state)); emit(); },
    stopAll(): void {
      for (const j of jobs) if (!isFinal(j.d.state)) { j.cancelled = true; j.d.state = 'cancelled'; j.chunks = []; j.c.trigger(); }
      jobs = [];
      emit();
    },
    list,
  };
}
