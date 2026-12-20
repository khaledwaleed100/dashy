import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { Connection } from './connection';
import { parsePairing } from './pairing';
import type { Pairing } from './protocol';

const KEY = 'pairing';

export const CONNECTION = new InjectionToken<Connection>('connection', { providedIn: 'root', factory: () => new Connection() });

export type Notice = { text: string; bad: boolean };

/** Owns the single Connection, the saved pairing and the toast, so pages can come and go. */
@Injectable({ providedIn: 'root' })
export class Session {
  readonly conn = inject(CONNECTION);
  private readonly _paired = signal(false);
  readonly paired = this._paired.asReadonly();
  readonly error = signal('');
  private readonly _notice = signal<Notice | null>(null);
  readonly notice = this._notice.asReadonly();
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const saved = parsePairing(localStorage.getItem(KEY) ?? '');
    if (saved) this.start(saved);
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

  pairFromText(text: string): boolean {
    const p = parsePairing(text.trim());
    if (!p) { this.error.set('That is not a valid pairing code.'); return false; }
    this.pairWith(p);
    return true;
  }

  pairWith(p: Pairing): void {
    localStorage.setItem(KEY, JSON.stringify(p));
    this.start(p);
  }

  unpair(): void {
    this.conn.disconnect();
    localStorage.removeItem(KEY);
    this._paired.set(false);
  }

  private start(p: Pairing): void {
    this.error.set('');
    this._paired.set(true);
    this.conn.connect(p);
  }
}
