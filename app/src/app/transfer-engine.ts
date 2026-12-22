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
export type DownloadState = 'queued' | 'reading' | 'waiting' | 'ready' | 'saving' | 'done' | 'failed' | 'cancelled';
export type Download = { name: string; size: number; got: number; state: DownloadState; error?: string; savedIn?: string };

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
  saveFail: "Couldn't save that file on this phone.",
  stopped: 'Transfers stopped because you paired with a different laptop.',
} as const;
// The laptop answered with a definite no and has already dropped the transfer: show its sentence and stop.
const FINAL_MSGS = new Set([
  "The laptop couldn't save that file.",
  "The laptop doesn't have enough free space for that file.",
  'That file is too large to send (2 GB limit).',
  "That name isn't allowed.",
  'Too many transfers are running. Finish or cancel one first.',
  "That file didn't arrive completely.",
]);

const TOO_LONG = 'The laptop took too long to respond.'; // said by the phone's own timer and by the laptop's
const defaultBackoff = (n: number) => Math.min(500 * 2 ** (n - 1), 4000);
const msgOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.');
const isFinal = (s: string) => s === 'done' || s === 'failed' || s === 'cancelled';

class Stop extends Error {}
// A cancel switch. Waiters register a listener that is removed again the moment their own promise settles,
// so nothing (least of all a 256 KiB chunk) stays reachable from a long-lived promise.
type Cancel = { subs: Set<() => void>; hit: boolean; trigger(): void };
function makeCancel(): Cancel {
  const c: Cancel = { subs: new Set(), hit: false, trigger() { c.hit = true; for (const f of [...c.subs]) f(); c.subs.clear(); } };
  return c;
}
// Waits for p, but gives up (throws Stop) the moment c fires.
const raced = <T>(p: Promise<T>, c: Cancel): Promise<T> => new Promise<T>((res, rej) => {
  const f = () => rej(new Stop());
  if (c.hit) { p.catch(() => undefined); f(); return; }
  c.subs.add(f);
  p.then((v) => { c.subs.delete(f); res(v); }, (e) => { c.subs.delete(f); rej(e); });
});
const sleep = (ms: number, c: Cancel): Promise<void> => new Promise<void>((res, rej) => {
  if (c.hit) { rej(new Stop()); return; }
  const f = () => { clearTimeout(t); rej(new Stop()); }; // a cancelled wait leaves no timer behind, at once
  const t = setTimeout(() => { c.subs.delete(f); res(); }, ms);
  c.subs.add(f);
});

// ---------------------------------------------------------------- uploads

type Job = {
  u: Upload; file: File | Blob; fileId: string | null; cancelled: boolean; running: boolean;
  restarted: boolean; fails: number; c: Cancel; cancelSent: boolean;
  endSent: boolean; // file.end has been sent for this laptop transfer: a restart could save the file twice
  err: string | null; // the last online failure, counted when the resume that follows makes no progress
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
  const orphans = new Set<string>(); // laptop transfers we could not cancel (link down): cancelled on reconnect

  const list = (): Upload[] => jobs.map((j) => ({ ...j.u }));
  const emit = () => onChange(list());
  const check = (j: Job) => { if (j.cancelled) throw new Stop(); };

  function setFinal(j: Job, state: 'failed' | 'done', text?: string): void {
    j.u.state = state;
    if (state === 'failed') j.u.error = text; else delete j.u.error;
    emit();
  }
  // Best-effort close of a laptop transfer. If it turns out the laptop had already saved it, the row is done.
  function sendCancel(j: Job | null, id: string): void {
    if (j) { if (j.cancelSent) return; j.cancelSent = true; }
    sender.send('file.cancel', { fileId: id }).then((r) => {
      orphans.delete(id);
      const x = r as { saved?: boolean; name?: string } | null;
      if (j && x?.saved === true && (j.u.state === 'cancelled' || j.u.state === 'failed') && jobs.includes(j)) {
        j.u.state = 'done'; j.u.savedAs = typeof x.name === 'string' ? x.name : undefined; delete j.u.error; emit();
      }
    }, () => { orphans.add(id); });
  }
  // Fail the row (and free the laptop's slot, best effort), then unwind the loop.
  function fail(j: Job, text: string): never {
    const id = j.fileId;
    j.fileId = null;
    setFinal(j, 'failed', text);
    if (id) { if (sender.online()) sendCancel(j, id); else orphans.add(id); }
    throw new Stop();
  }
  const pause = async (j: Job) => { const ms = backoff(Math.max(j.fails, 1)); if (ms > 0) await sleep(ms, j.c); };

  function restartOrFail(j: Job): void {
    if (j.restarted) fail(j, GONE);
    j.restarted = true; j.fileId = null; j.u.sent = 0; j.fails = 0; j.endSent = false; j.err = null; emit();
  }

  // Ask the laptop how much it has; continue from that, never from our own counter.
  async function resync(j: Job): Promise<void> {
    for (;;) {
      check(j);
      if (!sender.online()) return;
      let s: { received?: unknown } | null;
      try { s = (await raced(sender.send('file.status', { fileId: j.fileId }), j.c)) as { received?: unknown } | null; }
      catch (e) {
        if (e instanceof Stop) throw e;
        if (!sender.online()) return;
        j.fails++;
        if (j.fails >= tries) fail(j, msgOf(e));
        await pause(j);
        continue;
      }
      check(j);
      if (s === null || s === undefined) { if (j.endSent) fail(j, MSG.unsure); restartOrFail(j); return; }
      const r = s.received;
      if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > j.u.size) fail(j, MSG.odd);
      const progressed = r > j.u.sent;
      j.u.sent = r;
      if (r < j.u.size) j.endSent = false; // the laptop cannot have finished with less than all of it
      if (progressed) j.fails = 0;
      else if (j.err !== null && ++j.fails >= tries) fail(j, j.err);
      j.err = null;
      emit();
      return;
    }
  }

  // A chunk or end that did not come back. Definite answers stop here; anything else asks the laptop where it is.
  async function failed(j: Job, text: string): Promise<void> {
    if (FINAL_MSGS.has(text)) fail(j, text);
    if (text === GONE) { if (j.endSent) fail(j, MSG.unsure); restartOrFail(j); return; }
    if (!sender.online()) return; // the loop waits for the link, then asks status
    j.err = text;
    await pause(j);
    if (j.fileId) await resync(j);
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
      // No answer at all (6 s) comes before the 8 s dead-link rule: try again, so a dead link ends as "waiting", not "failed".
      if (msgOf(e) !== TOO_LONG || ++j.fails >= tries) return fail(j, msgOf(e));
      return pause(j);
    }
    if (!r || typeof r.fileId !== 'string') fail(j, MSG.odd);
    j.fileId = r.fileId; j.endSent = false; j.fails = 0;
    j.u.sent = typeof r.received === 'number' && r.received >= 0 && r.received < j.u.size ? r.received : 0;
    emit();
  }

  async function sendChunk(j: Job): Promise<void> {
    const start = j.u.sent, end = Math.min(start + chunk, j.u.size);
    let data: string;
    try { data = toBase64(await raced(read(j.file, start, end), j.c)); }
    catch (e) { if (e instanceof Stop) throw e; return fail(j, MSG.read); }
    check(j);
    let r: { received?: unknown } | null;
    try { r = (await raced(sender.send('file.chunk', { fileId: j.fileId, offset: start, data }), j.c)) as typeof r; }
    catch (e) {
      if (e instanceof Stop) throw e;
      await failed(j, msgOf(e));
      return;
    }
    check(j);
    const rec = r?.received;
    if (typeof rec !== 'number' || !Number.isInteger(rec) || rec <= start || rec > j.u.size) { await failed(j, MSG.odd); return; }
    j.fails = 0; j.err = null; j.u.sent = rec; emit();
  }

  async function finish(j: Job): Promise<boolean> {
    j.endSent = true; // set BEFORE sending: a lost reply must never lead to a second copy
    try {
      const r = (await raced(sender.send('file.end', { fileId: j.fileId }), j.c)) as { name?: unknown } | null;
      check(j);
      j.fileId = null;
      j.u.savedAs = typeof r?.name === 'string' ? r.name : j.u.name;
      setFinal(j, 'done');
      return true;
    } catch (e) {
      if (e instanceof Stop) throw e;
      await failed(j, msgOf(e));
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
        const j: Job = { u, file: f, fileId: null, cancelled: false, running: false, restarted: false, fails: 0, c: makeCancel(), cancelSent: false, endSent: false, err: null };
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
      if (j.fileId) { if (sender.online()) sendCancel(j, j.fileId); else orphans.add(j.fileId); }
      emit();
      pump();
    },
    retry(id: number): void {
      const j = jobs.find((x) => x.u.id === id);
      if (!j || j.u.state !== 'failed' || j.u.size <= 0 || j.u.size > MAX_SEND) return;
      j.fileId = null; j.restarted = false; j.fails = 0; j.err = null; j.endSent = false; j.cancelSent = false;
      j.u.sent = 0; j.u.state = 'queued'; delete j.u.error; j.c = makeCancel();
      emit();
      pump();
    },
    clearFinished(): void { jobs = jobs.filter((j) => !isFinal(j.u.state)); emit(); },
    /** The link is back: close laptop transfers we could not cancel while it was down (best effort). */
    flushOrphans(): void { for (const id of [...orphans]) sendCancel(null, id); },
    /** Stop everything without talking to the laptop (the link is gone for good). */
    stopAll(): void {
      for (const j of jobs) if (!isFinal(j.u.state)) { j.cancelled = true; j.cancelSent = true; j.u.state = 'cancelled'; j.c.trigger(); }
      jobs = [];
      orphans.clear();
      emit();
    },
    list,
  };
}

// ---------------------------------------------------------------- downloads

type DJob = { d: Download; cancelled: boolean; c: Cancel; chunks: Uint8Array[]; first: number | null; blob: Blob | null; saving: AbortController | null; running: boolean };

export function createDownloader(o: {
  sender: Sender;
  save: (blob: Blob, name: string, signal: AbortSignal) => Promise<{ where: string } | undefined>;
  chunk?: number; resumeTries?: number; maxParallel?: number; backoff?: (n: number) => number;
  onChange: (d: Download[]) => void;
}) {
  const { sender, save, onChange } = o;
  const chunk = o.chunk ?? CHUNK, tries = o.resumeTries ?? 3, maxParallel = o.maxParallel ?? 2, backoff = o.backoff ?? defaultBackoff;
  let jobs: DJob[] = [];

  const list = (): Download[] => jobs.map((j) => ({ ...j.d }));
  const emit = () => onChange(list());
  const check = (j: DJob) => { if (j.cancelled) throw new Stop(); };
  function fail(j: DJob, text: string): never { j.d.state = 'failed'; j.d.error = text; j.chunks = []; j.blob = null; emit(); throw new Stop(); }
  const release = (j: DJob) => { j.chunks = []; j.blob = null; };

  async function run(j: DJob): Promise<void> {
    let fails = 0;
    j.d.state = 'reading'; emit();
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
        const size = r.size, eof = r.eof === true;
        if (j.first === null) {
          if (size > MAX_SAVE) fail(j, MSG.tooBig);
          j.first = size; j.d.size = size;
        } else if (size !== j.first) fail(j, MSG.changed);
        let bytes: Uint8Array;
        try { bytes = fromBase64(r.data); } catch { return fail(j, MSG.badPart); }
        r = null; // the base64 text is no longer needed
        fails = 0;
        if (bytes.length > 0) { j.chunks.push(bytes); j.d.got += bytes.length; }
        if (j.d.got > j.first) fail(j, MSG.changed);
        emit();
        if (eof || j.d.got >= j.first) {
          if (j.d.got !== j.first) fail(j, MSG.changed);
          break;
        }
        if (bytes.length === 0) fail(j, MSG.badPart); // no progress and no end: never loop
      }
      j.blob = new Blob(j.chunks as BlobPart[]);
      j.chunks = [];
      j.d.state = 'ready'; emit(); // the user taps Save: a fresh gesture the share sheet will accept
    } catch (e) {
      if (!(e instanceof Stop)) { try { fail(j, MSG.cantSave); } catch { /* unwound */ } }
    } finally {
      j.running = false;
      pump();
    }
  }

  function pump(): void {
    let running = jobs.filter((j) => j.running).length;
    for (const j of jobs) {
      if (running >= maxParallel) break;
      if (j.d.state === 'queued' && !j.running && !j.cancelled) { j.running = true; running++; void run(j); }
    }
  }

  return {
    start(name: string, size: number): void {
      const old = jobs.find((j) => j.d.name === name);
      if (old && !isFinal(old.d.state)) return;
      if (old) release(old);
      jobs = jobs.filter((j) => j !== old);
      const j: DJob = { d: { name, size, got: 0, state: 'queued' }, cancelled: false, c: makeCancel(), chunks: [], first: null, blob: null, saving: null, running: false };
      jobs.push(j);
      if (size > MAX_SAVE) { j.d.state = 'failed'; j.d.error = MSG.tooBig; emit(); return; }
      emit();
      pump();
    },
    /** Hand a finished download (state `ready`, or a failed save) to the user. Done only once `save` has resolved: then it answers where the file went, otherwise null. */
    async save(name: string): Promise<string | null> {
      const j = jobs.find((x) => x.d.name === name);
      if (!j || !j.blob || j.saving || (j.d.state !== 'ready' && j.d.state !== 'failed')) return null;
      const stop = j.saving = new AbortController();
      j.d.state = 'saving'; delete j.d.error; emit();
      try {
        const where = (await save(j.blob, j.d.name, stop.signal))?.where ?? '';
        if (!jobs.includes(j) || !j.blob) return null; // cancelled meanwhile
        release(j); j.d.state = 'done'; if (where) j.d.savedIn = where; emit();
        return where;
      } catch (e) {
        if (!jobs.includes(j) || !j.blob) return null;
        if ((e as Error)?.name === 'AbortError') j.d.state = 'ready'; // the user closed the share sheet
        else { j.d.state = 'failed'; j.d.error = MSG.saveFail; }
        emit();
        return null;
      } finally { j.saving = null; }
    },
    cancel(name: string): void {
      const j = jobs.find((x) => x.d.name === name);
      if (!j || isFinal(j.d.state)) return;
      j.cancelled = true; j.d.state = 'cancelled'; delete j.d.error; release(j); j.saving?.abort(); j.c.trigger(); emit(); pump();
    },
    clearFinished(): void { for (const j of jobs) if (isFinal(j.d.state)) release(j); jobs = jobs.filter((j) => !isFinal(j.d.state)); emit(); },
    stopAll(): void {
      for (const j of jobs) { if (!isFinal(j.d.state)) { j.cancelled = true; j.d.state = 'cancelled'; j.saving?.abort(); j.c.trigger(); } release(j); }
      jobs = [];
      emit();
    },
    list,
  };
}
