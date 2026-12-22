import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { CONNECTION, Session } from './session';
import { MSG, createDownloader, createUploader, type Download, type Sender, type Upload } from './transfer-engine';

/** Hands a downloaded file to the user: the share sheet when the phone offers it, else a normal download. Rejects with an AbortError when the user dismisses the share sheet. */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  try {
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e; // the user closed the share sheet: the caller keeps the file ready
    // anything else: fall through to the plain download
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const readSlice = async (f: File | Blob, start: number, end: number): Promise<Uint8Array> => new Uint8Array(await f.slice(start, end).arrayBuffer());

/** Owns the transfer queue for the whole app, so sends carry on while the user moves between pages. */
@Injectable({ providedIn: 'root' })
export class Transfers implements OnDestroy {
  private readonly conn = inject(CONNECTION);
  private readonly session = inject(Session);
  readonly uploads = signal<Upload[]>([]);
  readonly downloads = signal<Download[]>([]);
  private waiters: (() => void)[] = [];
  private told = new Set<string>();
  private lastPairing = '';

  private readonly sender: Sender = {
    send: (cmd, args, timeoutMs) => this.conn.send(cmd, args, timeoutMs),
    online: () => this.conn.state() === 'online',
    whenOnline: () => (this.conn.state() === 'online' ? Promise.resolve() : new Promise<void>((r) => this.waiters.push(r))),
  };
  private readonly up = createUploader({
    sender: this.sender,
    read: readSlice,
    onChange: (u) => { this.uploads.set(u); this.tellFailures(u.filter((x) => x.state === 'failed').map((x) => `u${x.id}`), u.filter((x) => x.state === 'failed').map((x) => `${x.name}: ${x.error ?? ''}`)); },
  });
  private readonly down = createDownloader({
    sender: this.sender,
    save: saveBlob,
    onChange: (d) => { this.downloads.set(d); this.tellFailures(d.filter((x) => x.state === 'failed').map((x) => `d${x.name}`), d.filter((x) => x.state === 'failed').map((x) => `${x.name}: ${x.error ?? ''}`)); },
  });

  constructor() {
    effect(() => {
      if (this.conn.state() === 'online') untracked(() => { this.wake(); this.up.flushOrphans(); });
    });
    effect(() => {
      // pairing with a different laptop: whatever was queued must never go to the new one
      const id = this.session.pairingId();
      untracked(() => {
        const prev = this.lastPairing;
        this.lastPairing = id;
        if (prev && id && id !== prev) {
          const active = this.uploads().length > 0 || this.downloads().length > 0;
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

  // One toast per failed row, said once.
  private tellFailures(keys: string[], texts: string[]): void {
    keys.forEach((k, i) => { if (!this.told.has(k)) { this.told.add(k); this.session.say(texts[i], true); } });
  }
  private wake(): void { const w = this.waiters; this.waiters = []; w.forEach((r) => r()); }

  add(files: File[]): void { this.up.add(files); }
  cancel(id: number): void { this.up.cancel(id); }
  retry(id: number): void {
    this.told.delete(`u${id}`);
    this.up.retry(id);
    if (this.up.list().find((u) => u.id === id)?.state === 'failed') this.told.add(`u${id}`); // refused again (empty / too large): no second toast
  }
  clearFinished(): void { this.up.clearFinished(); this.down.clearFinished(); }
  download(name: string, size: number): void { this.told.delete(`d${name}`); this.down.start(name, size); }
  cancelDownload(name: string): void { this.down.cancel(name); }
  /** Tapped Save on a finished download: a fresh gesture for the share sheet. */
  saveDownload(name: string): Promise<void> { this.told.delete(`d${name}`); return this.down.save(name); }

  stopAll(): void {
    this.up.stopAll();
    this.down.stopAll();
    this.told.clear();
    this.wake(); // waiters see the cancel and unwind
  }

  ngOnDestroy(): void { this.stopAll(); }
}
