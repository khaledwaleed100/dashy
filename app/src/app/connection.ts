import { signal } from '@angular/core';
import type { Pairing, Stats } from './protocol';

export type ConnState = 'idle' | 'connecting' | 'online' | 'reconnecting';

const defaultBackoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 10000);

export class Connection {
  readonly state = signal<ConnState>('idle');
  readonly stats = signal<Stats | null>(null);
  readonly history = signal<Stats[]>([]); // last 60 s, for sparklines
  private ws: WebSocket | null = null;
  private pairing: Pairing | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private socketFactory: (url: string) => WebSocket = (u) => new WebSocket(u),
    private backoff: (attempt: number) => number = defaultBackoff,
    private timeoutMs = 6000,
  ) {}

  private nextId = 1;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();

  /** Run a command on the laptop. Rejects with a message fit to show the user. */
  send(cmd: string, args?: { level?: number }): Promise<unknown> {
    const ws = this.ws;
    if (this.state() !== 'online' || !ws) return Promise.reject(new Error('Not connected to your laptop.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('The laptop took too long to respond.')); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ type: 'cmd', id, cmd, args }));
    });
  }

  private failPending(msg: string): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(msg)); }
    this.pending.clear();
  }

  connect(p: Pairing): void {
    this.disconnect();
    this.pairing = p;
    this.state.set('connecting');
    this.open();
  }

  disconnect(): void {
    this.pairing = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    this.failPending('Connection lost.');
    ws?.close();
    this.state.set('idle');
  }

  private open(): void {
    const p = this.pairing;
    if (!p) return;
    const ws = this.socketFactory(p.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: p.token }));
    ws.onmessage = (e) => {
      let m: { type?: string; id?: number; ok?: boolean; data?: unknown; error?: string } & Partial<Stats>;
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m?.type === 'ready') { this.attempt = 0; this.state.set('online'); }
      else if (m?.type === 'result' && typeof m.id === 'number') {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id); clearTimeout(p.timer);
        m.ok ? p.resolve(m.data) : p.reject(new Error(m.error || 'That did not work.'));
      } else if (m?.type === 'stats') {
        this.stats.set(m as Stats);
        this.history.update((h) => [...h.slice(-59), m as Stats]);
      }
    };
    ws.onclose = () => {
      this.failPending('Connection lost.');
      if (this.ws !== ws || !this.pairing) return;
      this.state.set('reconnecting');
      this.timer = setTimeout(() => this.open(), this.backoff(this.attempt++));
    };
    ws.onerror = () => {}; // close always follows; retry is handled there
  }
}
