import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { FILES_PLUGIN, type FilesState, type PhoneOffer, type PhoneTransfer, type Picked } from './native/files';
import { Session } from './session';
import { WATCH_PLUGIN, onResume } from './watch';

/** What the laptop keeps free beyond the files themselves. */
export const SPARE = 268_435_456;
export const NO_ROOM = "Your laptop doesn't have enough free space for that.";
export const HOME_ONLY_FILES = 'Sending files works at home only.';
export const OLD_LAPTOP = 'Update Rabtix on your laptop to send files.';
const ASKED = 'files-notify-asked';

export type Room = { drive: string; folder: string; free: number };

export async function laptopRoom(session: Session): Promise<Room | null> {
  try {
    const r = (await session.conn.send('xfer.room')) as Partial<Room> | null;
    return r && typeof r.drive === 'string' && typeof r.folder === 'string' && typeof r.free === 'number' ? (r as Room) : null;
  } catch { return null; } // the laptop checks again itself when the offer arrives
}

/** The phone's file service as the pages see it: it moves the bytes, this only shows its state and passes on taps. */
@Injectable({ providedIn: 'root' })
export class Transfers {
  private readonly plugin = inject(FILES_PLUGIN);
  private readonly watch = inject(WATCH_PLUGIN);
  private readonly session = inject(Session);
  readonly supported = this.plugin !== null;
  readonly list = signal<PhoneTransfer[]>([]);
  readonly offers = signal<PhoneOffer[]>([]);
  readonly free = signal(0);
  /** When each offer runs out, by this phone's clock. */
  readonly until = new Map<string, number>();
  readonly answered = signal<ReadonlySet<string>>(new Set());
  private readonly hidden = signal<ReadonlySet<string>>(new Set());
  /** The offer to ask about now; `waiting` also has the ones put aside. */
  readonly asking = computed(() => this.offers().find((o) => !this.hidden().has(o.offerId)) ?? null);
  readonly waiting = computed(() => this.offers().filter((o) => this.hidden().has(o.offerId)));
  private sending = false;
  private changes = 0;

  constructor() {
    const p = this.plugin;
    if (!p) return;
    const off = inject(DestroyRef);
    const handle = p.addListener('change', (s) => this.take(s));
    const stop = onResume(() => void this.refresh());
    off.onDestroy(() => { stop(); void handle.then((h) => h.remove()); });
    let pairing: string | null = null;
    effect(() => {
      const id = this.session.pairingId();
      untracked(() => {
        if (pairing !== null && pairing !== id) { this.take({ transfers: [], offers: [], free: this.free() }); this.hidden.set(new Set()); }
        pairing = id;
        void this.refresh();
      });
    });
  }

  private take(s: FilesState): void {
    this.changes++;
    this.until.clear();
    for (const o of s.offers) this.until.set(o.offerId, Date.now() + o.secondsLeft * 1000);
    this.list.set(s.transfers);
    this.offers.set(s.offers);
    this.free.set(s.free);
  }

  async refresh(): Promise<void> {
    const before = this.changes;
    try {
      const s = await this.plugin?.state();
      if (s && before === this.changes) this.take(s); // a change that arrived meanwhile is newer
    } catch { /* the next change brings it */ }
  }

  hide(offerId: string): void { this.hidden.update((h) => new Set(h).add(offerId)); }
  show(offerId: string): void { this.hidden.update((h) => new Set([...h].filter((x) => x !== offerId))); }

  /** Sends what was picked, scanned or shared. False: nothing was sent (and the reason was said). */
  async send(files: Picked[]): Promise<boolean> {
    const p = this.plugin;
    if (!p || !files.length || this.sending) return false;
    this.sending = true;
    try {
      const room = await laptopRoom(this.session);
      if (room && files.reduce((a, f) => a + f.size, 0) + SPARE > room.free) { this.session.say(NO_ROOM, true); return false; }
      await this.askOnce();
      await p.send({ refs: files.map((f) => f.ref) });
      return true;
    } catch (e) {
      this.session.say((e as Error).message, true);
      return false;
    } finally { this.sending = false; }
  }

  async answer(offerId: string, accept: boolean): Promise<void> {
    const p = this.plugin;
    if (!p || this.answered().has(offerId)) return; // a second tap
    this.answered.update((a) => new Set(a).add(offerId));
    try {
      if (accept) await this.askOnce();
      await p.answer({ offerId, accept });
    } catch (e) {
      this.answered.update((a) => new Set([...a].filter((x) => x !== offerId)));
      this.session.say((e as Error).message, true);
    }
  }

  cancel(id: string): void { this.act(this.plugin?.cancel({ id })); }
  clear(): void { this.act(this.plugin?.clear()); }

  private act(call: Promise<void> | undefined): void {
    void call?.then(() => this.refresh(), (e) => this.session.say((e as Error).message, true));
  }

  // Once, for the progress notification. A no changes nothing else.
  private async askOnce(): Promise<void> {
    if (!this.watch || localStorage.getItem(ASKED)) return;
    localStorage.setItem(ASKED, '1');
    try { await this.watch.askNotifications(); } catch { /* sending goes on */ }
  }
}
