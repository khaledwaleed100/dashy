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
  ) {}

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
      let m: { type?: string } & Partial<Stats>;
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m?.type === 'ready') { this.attempt = 0; this.state.set('online'); }
      else if (m?.type === 'stats') {
        this.stats.set(m as Stats);
        this.history.update((h) => [...h.slice(-59), m as Stats]);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws || !this.pairing) return;
      this.state.set('reconnecting');
      this.timer = setTimeout(() => this.open(), this.backoff(this.attempt++));
    };
    ws.onerror = () => {}; // close always follows; retry is handled there
  }
}
