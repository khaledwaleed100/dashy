import { signal } from '@angular/core';
import type { ArtState, ClipItem, LyricsState, NowPlaying, Pairing, Stats, TrackState } from './protocol';

export type ConnState = 'idle' | 'connecting' | 'online' | 'reconnecting';

const defaultBackoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 10000);

export class Connection {
  readonly state = signal<ConnState>('idle');
  readonly stats = signal<Stats | null>(null);
  readonly track = signal<TrackState | null>(null);
  readonly art = signal<ArtState | null>(null);
  readonly lyrics = signal<LyricsState | null>(null);
  readonly clips = signal<ClipItem[]>([]); // newest first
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
  send(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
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
      let m: { type?: string; id?: number; ok?: boolean; data?: unknown; error?: string; track?: NowPlaying | null; items?: unknown; item?: ClipItem; key?: string; synced?: boolean; lines?: LyricsState['lines'] } & Partial<Stats>;
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m?.type === 'ready') { this.attempt = 0; this.state.set('online'); }
      else if (m?.type === 'result' && typeof m.id === 'number') {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id); clearTimeout(p.timer);
        m.ok ? p.resolve(m.data) : p.reject(new Error(m.error || 'That did not work.'));
      } else if (m?.type === 'nowPlaying') {
        this.track.set(m.track ? { ...m.track, at: Date.now() } : null);
      } else if (m?.type === 'art' && typeof m.key === 'string') {
        this.art.set({ key: m.key, data: typeof m.data === 'string' ? m.data : null });
      } else if (m?.type === 'lyrics' && typeof m.key === 'string') {
        this.lyrics.set({ key: m.key, synced: !!m.synced, lines: Array.isArray(m.lines) ? m.lines : null });
      } else if (m?.type === 'clipList' && Array.isArray(m.items)) {
        this.clips.set(m.items as ClipItem[]);
      } else if (m?.type === 'clipAdd' && m.item && typeof m.item.id === 'number') {
        const it = m.item;
        this.clips.update((l) => [it, ...l.filter((x) => x.id !== it.id)]);
      } else if (m?.type === 'clipDel' && typeof m.id === 'number') {
        this.clips.update((l) => l.filter((x) => x.id !== m.id));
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
