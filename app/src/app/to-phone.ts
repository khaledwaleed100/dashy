import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { fromBase64 } from './bytes';
import { SAVE_FILE, savedText } from './save-file';
import { CONNECTION, Session } from './session';

// The files in the laptop's "To phone" folder: read with file.read, kept in memory, saved on the second tap.

export type Sender = {
  send(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  online(): boolean;
  whenOnline(): Promise<void>;
};
export type DownloadState = 'queued' | 'reading' | 'waiting' | 'ready' | 'saving' | 'done' | 'failed' | 'cancelled';
export type Download = { name: string; size: number; got: number; state: DownloadState; error?: string; savedIn?: string };

export const CHUNK = 262_144;
export const MAX_SAVE = 209_715_200;
export const MSG = {
  tooBig: 'That file is too big to save on the phone (200 MB limit).',
  changed: 'That file changed while saving it.',
  cantSave: "Couldn't save that file.",
  badPart: "That part of the file isn't valid.",
  saveFail: "Couldn't save that file on this phone.",
  stopped: 'Transfers stopped because you paired with a different laptop.',
} as const;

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
/** Owns the downloads for the whole app, so they carry on while the user moves between pages. */
@Injectable({ providedIn: 'root' })
export class ToPhone implements OnDestroy {
  private readonly conn = inject(CONNECTION);
  private readonly session = inject(Session);
  readonly downloads = signal<Download[]>([]);
  private waiters: (() => void)[] = [];
  private told = new Set<string>();
  private lastPairing = '';

  private readonly down = createDownloader({
    sender: {
      send: (cmd, args, timeoutMs) => this.conn.send(cmd, args, timeoutMs),
      online: () => this.conn.state() === 'online',
      whenOnline: () => (this.conn.state() === 'online' ? Promise.resolve() : new Promise<void>((r) => this.waiters.push(r))),
    },
    save: inject(SAVE_FILE),
    onChange: (d) => {
      this.downloads.set(d);
      for (const x of d) if (x.state === 'failed' && !this.told.has(x.name)) { this.told.add(x.name); this.session.say(`${x.name}: ${x.error ?? ''}`, true); } // once per row
    },
  });

  constructor() {
    effect(() => { if (this.conn.state() === 'online') untracked(() => this.wake()); });
    effect(() => {
      // pairing with a different laptop: whatever was queued must never be asked of the new one
      const id = this.session.pairingId();
      untracked(() => {
        const prev = this.lastPairing;
        this.lastPairing = id;
        if (prev && id && id !== prev) {
          const active = this.downloads().length > 0;
          this.stopAll();
          if (active) this.session.say(MSG.stopped, true);
        }
      });
    });
    effect(() => {
      // unpaired, or the laptop refused our code: nothing can continue
      if (!this.session.paired() || this.conn.badCode()) untracked(() => this.stopAll());
    });
  }

  private wake(): void { const w = this.waiters; this.waiters = []; w.forEach((r) => r()); }

  clearFinished(): void { this.down.clearFinished(); }
  download(name: string, size: number): void { this.told.delete(name); this.down.start(name, size); }
  cancelDownload(name: string): void { this.down.cancel(name); }
  /** Tapped Save on a finished download: a fresh gesture for the share sheet. */
  async saveDownload(name: string): Promise<void> {
    this.told.delete(name);
    const where = await this.down.save(name);
    if (where) this.session.say(savedText(where), false);
  }

  stopAll(): void {
    this.down.stopAll();
    this.told.clear();
    this.wake(); // waiters see the cancel and unwind
  }

  ngOnDestroy(): void { this.stopAll(); }
}
