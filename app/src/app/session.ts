import { Injectable, InjectionToken, effect, inject, signal, untracked } from '@angular/core';
import { Connection } from './connection';
import { FILES_PLUGIN, type FilesPlugin } from './native/files';
import { PAIR_MESSAGES } from './pair-probe';
import { isOldCode, OLD_LAPTOP, parsePairing } from './pairing';
import type { Pairing } from './protocol';
import { Watch, onResume } from './watch';

const KEY = 'pairing';
const NAME_KEY = 'laptop-name';

export const CONNECTION = new InjectionToken<Connection>('connection', { providedIn: 'root', factory: () => {
  const conn = new Connection();
  onResume(() => conn.wake());
  return conn;
} });

export type Notice = { text: string; bad: boolean };

/** Owns the single Connection, the saved pairing and the toast, so pages can come and go. */
@Injectable({ providedIn: 'root' })
export class Session {
  readonly conn = inject(CONNECTION);
  private readonly watch = inject(Watch);
  private readonly files = inject(FILES_PLUGIN);
  private filing: Promise<unknown> = Promise.resolve();
  private readonly _paired = signal(false);
  readonly paired = this._paired.asReadonly();
  /** Who we are paired with (the laptop's secret code), '' when unpaired. Changes when the user pairs with a different laptop. */
  readonly pairingId = signal('');
  readonly error = signal('');
  private readonly _laptopName = signal(localStorage.getItem(NAME_KEY) || '');
  /** The laptop's name for screens; "Your laptop" until we learn it (older agents never say). */
  readonly laptopName = () => this._laptopName() || 'Your laptop';
  private readonly _notice = signal<Notice | null>(null);
  readonly notice = this._notice.asReadonly();
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.conn.onFiles = (message) => this.tellFiles((f) => f.pushed({ message }));
    this.conn.onKey = (p) => this.keep(p);
    const stored = localStorage.getItem(KEY) ?? '';
    const saved = parsePairing(stored);
    if (saved) this.start(saved);
    else if (isOldCode(stored)) { localStorage.removeItem(KEY); this.error.set(OLD_LAPTOP); }
    effect(() => {
      const n = this.conn.laptopName();
      if (n) untracked(() => { this._laptopName.set(n); localStorage.setItem(NAME_KEY, n); });
    });
    effect(() => {
      // the laptop's code changed (reinstall): the saved pairing can never work again
      if (this.conn.badCode()) untracked(() => { this.unpair(true); this.error.set(PAIR_MESSAGES.badCode); });
    });
  }

  say(text: string, bad = false): void {
    this._notice.set({ text, bad });
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this._notice.set(null), bad ? 6000 : 2800); // errors stay long enough to read
  }

  // Failures become a plain on-screen message; callers only see ok / data.
  async run(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; data?: unknown }> {
    try {
      return { ok: true, data: await this.conn.send(cmd, args, timeoutMs) };
    } catch (e) {
      this.say((e as Error).message, true);
      return { ok: false };
    }
  }

  pairWith(p: Pairing, name: string | null = null): void {
    // another laptop: nothing queued or running may reach it
    if (this.pairingId() && this.pairingId() !== p.key) this.tellFiles((f) => f.clearPairing());
    localStorage.setItem(KEY, JSON.stringify(p));
    this.setName(name);
    this.start(p);
    void this.watch.repaired().then(() => this.sayAlertProblem()); // alerts that are on move to the new pairing
  }

  /** refused: the laptop turned our code down, as opposed to the user unpairing. */
  unpair(refused = false): void {
    this.conn.disconnect();
    localStorage.removeItem(KEY);
    this.setName(null);
    this._paired.set(false);
    this.pairingId.set('');
    this.tellFiles((f) => f.clearPairing());
    // the alert service must not outlive the pairing
    void this.watch.disable(refused).then(() => this.sayAlertProblem());
  }

  private sayAlertProblem(): void {
    if (this.watch.problem()) this.say(this.watch.problem(), true);
  }

  private setName(name: string | null): void {
    this._laptopName.set(name ?? '');
    if (name) localStorage.setItem(NAME_KEY, name); else localStorage.removeItem(NAME_KEY);
  }

  private start(p: Pairing): void {
    this.error.set('');
    this._paired.set(true);
    this.pairingId.set(p.key);
    this.tellServices(p);
    this.conn.connect(p);
  }

  // This phone's own key replaces the QR secret. It is the same laptop, so pairingId stays.
  private keep(p: Pairing): void {
    localStorage.setItem(KEY, JSON.stringify(p));
    this.tellServices(p);
    void this.watch.repaired().then(() => this.sayAlertProblem());
  }

  // The Android services get this phone's own key only, never the QR code's secret.
  private tellServices(p: Pairing): void {
    if (p.id !== 'pair') this.tellFiles((f) => f.setPairing({ url: p.url, id: p.id, key: p.key, name: this._laptopName() }));
  }

  // one call at a time, in the order asked; the file service never stops the rest of the app
  private tellFiles(call: (f: FilesPlugin) => Promise<void>): void {
    const f = this.files;
    if (f) this.filing = this.filing.then(() => call(f)).catch(() => undefined);
  }
}
