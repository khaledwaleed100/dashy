import { signal } from '@angular/core';
import type { ArtState, ClipItem, LyricsState, NowPlaying, Pairing, SentItem, Stats, TrackState, YtAccount } from './protocol';
import { validAway } from './pairing';
import { routedSocket, type RoutedSocket, type Route } from './routed-socket';
import { secureSocket } from './secure-socket';
import { webLink } from './send-link';

export type ConnState = 'idle' | 'connecting' | 'online' | 'reconnecting';

/** The phone's model from the browser's name, so the laptop can say which phone this is. */
export function phoneModel(ua: string): string | undefined {
  const m = /Android [^;)]+; ([^;)]+?)(?: Build\/[^)]*|; wv)?\)/.exec(ua)?.[1];
  return m && m !== 'K' ? m.slice(0, 40) : undefined; // "K": a browser that hides the model
}

const defaultBackoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 10000);
const REFUSED_WAIT = 30_000;
// Away: the phone says it is there, waits longer (stats come every 3 s), moves 30 times a second, and looks for home.
const AWAY_PING = 2000, AWAY_STALE = 15_000, AWAY_MOVE = 33, LOOK_HOME = 30_000, LOOK_LIMIT = 5000;
const LIMIT_WAIT = 30_000;
type Move = { type: 'in'; k: 'move' | 'scroll'; dx: number; dy: number };

export class Connection {
  readonly state = signal<ConnState>('idle');
  readonly stats = signal<Stats | null>(null);
  readonly track = signal<TrackState | null>(null);
  readonly art = signal<ArtState | null>(null);
  readonly lyrics = signal<LyricsState | null>(null);
  readonly clips = signal<ClipItem[]>([]); // newest first
  readonly history = signal<Stats[]>([]); // last 60 s, for sparklines
  readonly ytAccount = signal<{ account: YtAccount; timedOut: boolean } | null>(null); // last sign-in result pushed by the laptop
  readonly laptopName = signal<string | null>(null); // from the laptop's ready message; null for older agents
  readonly agentVersion = signal<string | null>(null); // from the laptop's ready message; null for older agents (they never push the sign-in result)
  readonly badCode = signal(false); // the last try was refused (1008 unauthorized) before ready. Nobody proved it was the laptop: keep the pairing, try again slowly
  readonly offlineSince = signal(Date.now()); // when the link was last lost, for the "can't reach your laptop" notice
  readonly features = signal<string[] | null>(null); // what the laptop program can do, from ready; [] for older agents, null until known
  readonly sent = signal<SentItem[]>([]); // links and texts the laptop sent here, newest first
  readonly route = signal<Route>('home');
  /** Why the relay turned us away: the laptop is not there, or away is used up for today. */
  readonly awayProblem = signal<'off' | 'limit' | null>(null);
  /** The laptop named another relay, or none: the saved pairing is to be updated. */
  onAway: ((p: Pairing) => void) | null = null;
  private pinging: ReturnType<typeof setInterval> | null = null;
  private looking: ReturnType<typeof setInterval> | null = null;
  private move: Move | null = null;
  private moveTimer: ReturnType<typeof setTimeout> | null = null;
  /** `offer` and `offerEnd` go to the phone's file service as the laptop wrote them. */
  onFiles: ((message: string) => void) | null = null;
  /** The laptop gave this phone a key of its own: save it in place of the QR code's secret. */
  onKey: ((p: Pairing) => void) | null = null;
  private ws: WebSocket | null = null;
  private pairing: Pairing | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private lastMsg = 0;
  private openedAt = 0;

  constructor(
    private socketFactory: (url: string, p: Pairing) => WebSocket = (_url, p) => routedSocket(p),
    private backoff: (attempt: number) => number = defaultBackoff,
    private timeoutMs = 6000,
    private staleMs = 8000, // the laptop sends stats every second; this long without anything means the link is dead
    private probeHome: (p: Pairing) => WebSocket = (p) => secureSocket(p), // the home road alone
  ) {}

  private nextId = 1;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout>; deadline: number }>();

  /** Run a command on the laptop. Rejects with a message fit to show the user. */
  send(cmd: string, args?: Record<string, unknown>, timeoutMs = this.timeoutMs): Promise<unknown> {
    const ws = this.ws;
    if (this.state() !== 'online' || !ws) return Promise.reject(new Error('Not connected to your laptop.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('The laptop took too long to respond.')); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, deadline: timeoutMs > this.staleMs ? Date.now() + timeoutMs : 0 });
      ws.send(JSON.stringify({ type: 'cmd', id, cmd, args }));
    });
  }

  /** Fire-and-forget message (no id, no reply, no timeout). Returns whether it was sent. */
  sendFast(msg: object): boolean {
    const ws = this.ws;
    if (this.state() !== 'online' || !ws) return false;
    if (ws.readyState !== undefined && ws.readyState !== 1) return false; // 1 = OPEN
    const k = (msg as { k?: unknown }).k;
    const moves = k === 'move' || k === 'scroll';
    if (moves && ws.bufferedAmount > 65536) return false; // link is backed up: drop stale movement, never buttons
    if (moves && this.route() === 'away') {
      this.gather(msg as Move);
      return true;
    }
    this.flushMove(); // what was waiting happened first
    try { ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  private gather(m: Move): void {
    if (this.move && this.move.k !== m.k) this.flushMove();
    if (this.move) { this.move.dx += m.dx; this.move.dy += m.dy; }
    else this.move = { ...m };
    this.moveTimer ??= setTimeout(() => this.flushMove(), AWAY_MOVE);
  }

  private flushMove(): void {
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    const m = this.move, ws = this.ws;
    this.move = null;
    if (!m || !ws || this.state() !== 'online') return;
    try { ws.send(JSON.stringify(m)); } catch { /* the link has just gone */ }
  }

  // A big reply (a clipboard picture, a screen capture) arrives as one message and is queued behind it: while a command
  // whose OWN timeout is longer than staleMs is still within that timeout, silence is expected. Commands with an
  // ordinary timeout (<= staleMs) store no deadline, so they never hold a dead link open.
  private latestDeadline(): number {
    let d = 0;
    for (const p of this.pending.values()) if (p.deadline > d) d = p.deadline;
    return d;
  }

  private failPending(msg: string): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(msg)); }
    this.pending.clear();
  }

  connect(p: Pairing): void {
    this.disconnect();
    this.pairing = p;
    this.state.set('connecting');
    this.badCode.set(false);
    this.laptopName.set(null);
    this.agentVersion.set(null);
    this.features.set(null);
    this.ytAccount.set(null);
    this.offlineSince.set(Date.now());
    this.open();
    // a dead Wi-Fi link often never closes the socket: notice the silence ourselves
    this.watchdog = setInterval(() => {
      const stale = this.route() === 'away' ? Math.max(this.staleMs, AWAY_STALE) : this.staleMs;
      if (this.state() === 'online' && this.ws && Date.now() - this.lastMsg > stale && Date.now() >= this.latestDeadline()) this.lost(this.ws);
    }, 1000);
  }

  /** Try again right now instead of waiting for the next scheduled attempt. */
  retryNow(): void {
    if (!this.pairing || this.state() === 'online') return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const old = this.ws;
    this.ws = null; // its late close event must not schedule another attempt
    old?.close();
    this.state.set('connecting');
    this.open();
  }

  /** Rabtix is in front again. Android froze it meanwhile and the laptop let go after 5 s of silence, so don't wait for the next look. */
  wake(): void {
    if (this.state() === 'online') {
      if (this.route() === 'away') this.lookHome(); // the phone may have walked in the door meanwhile
      if (Date.now() - this.lastMsg < 5000 || Date.now() < this.latestDeadline() || !this.ws) return;
      this.lost(this.ws);
    } else if (this.ws && Date.now() - this.openedAt < 1500) return; // an attempt has only just begun
    this.retryNow();
  }

  disconnect(): void {
    this.pairing = null;
    this.badCode.set(false);
    this.laptopName.set(null);
    this.agentVersion.set(null);
    this.features.set(null);
    this.ytAccount.set(null);
    this.sent.set([]); // another laptop's (or nobody's) from here on
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    const ws = this.ws;
    this.ws = null;
    this.failPending('Connection lost.');
    ws?.close();
    this.leftRoad();
    this.awayProblem.set(null);
    this.state.set('idle');
  }

  // Starts and stops what only the away road needs.
  private onRoad(route: Route): void {
    this.leftRoad();
    this.route.set(route);
    if (route !== 'away') return;
    this.pinging = setInterval(() => { try { this.ws?.send('{"type":"ping"}'); } catch { /* closing */ } }, AWAY_PING);
    this.looking = setInterval(() => this.lookHome(), LOOK_HOME);
  }

  private leftRoad(): void {
    if (this.pinging) clearInterval(this.pinging);
    if (this.looking) clearInterval(this.looking);
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.pinging = this.looking = this.moveTimer = null;
    this.move = null;
  }

  // Back at home? Only a finished handshake says so. The switch waits while something is still being answered.
  private lookHome(): void {
    const p = this.pairing;
    if (!p) return;
    const probe = this.probeHome(p);
    const give = setTimeout(() => probe.close(), LOOK_LIMIT);
    probe.onerror = () => {};
    probe.onclose = () => clearTimeout(give);
    probe.onopen = () => {
      clearTimeout(give);
      probe.close();
      if (this.route() !== 'away' || this.state() !== 'online' || this.pending.size || !this.ws) return;
      const old = this.ws;
      this.ws = null; // its late close event must not schedule another attempt
      old.close();
      this.leftRoad();
      this.offlineSince.set(Date.now());
      this.state.set('connecting');
      this.open();
    };
  }

  private open(): void {
    const p = this.pairing;
    if (!p) return;
    const ws = this.socketFactory(p.url, p);
    this.ws = ws;
    this.openedAt = Date.now();
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', name: phoneModel(navigator.userAgent), can: ['xfer', 'link', 'sent', 'key'] }));
    ws.onmessage = (e) => {
      let m: { away?: unknown; type?: string; id?: number; ok?: boolean; data?: unknown; error?: string; track?: NowPlaying | null; items?: unknown; item?: ClipItem; key?: string; synced?: boolean; lines?: LyricsState['lines']; name?: string; version?: string; features?: unknown; account?: YtAccount; timedOut?: boolean } & Partial<Stats>;
      this.lastMsg = Date.now();
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m?.type === 'ready') {
        this.attempt = 0; this.lastMsg = Date.now();
        this.badCode.set(false);
        this.awayProblem.set(null);
        this.onRoad((ws as Partial<RoutedSocket>).route ?? 'home');
        this.heardAway(m);
        this.laptopName.set(typeof m.name === 'string' && m.name ? m.name : null);
        this.agentVersion.set(typeof m.version === 'string' && m.version ? m.version : null);
        this.features.set(Array.isArray(m.features) ? m.features.filter((f): f is string => typeof f === 'string') : []);
        this.state.set('online');
      }
      else if (m?.type === 'key') {
        this.gotKey(m as { id?: unknown; key?: unknown });
      } else if (m?.type === 'result' && typeof m.id === 'number') {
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
      } else if (m?.type === 'ytAccount' && m.account && typeof m.account.signedIn === 'boolean') {
        this.ytAccount.set({ account: m.account, timedOut: !!m.timedOut });
      } else if (m?.type === 'offer' || m?.type === 'offerEnd') {
        this.onFiles?.(e.data as string);
      } else if (m?.type === 'sent') {
        this.addSent(m as { id?: unknown; kind?: unknown; url?: unknown });
      } else if (m?.type === 'stats') {
        this.stats.set(m as Stats);
        this.history.update((h) => [...h.slice(-59), m as Stats]);
      }
    };
    ws.onclose = (e?: CloseEvent) => {
      const refused = this.ws === ws && this.state() !== 'online' && e?.code === 1008 && e.reason === 'unauthorized';
      if (refused) this.badCode.set(true);
      if (this.ws === ws && this.state() !== 'online') this.awayProblem.set(e?.code === 4004 ? 'off' : e?.code === 4029 ? 'limit' : null);
      this.lost(ws, refused ? REFUSED_WAIT : e?.code === 4029 ? LIMIT_WAIT : undefined);
    };
    ws.onerror = () => {}; // close always follows; retry is handled there
  }

  // Kept with the pairing, so the next try knows the way. An older laptop says nothing of it.
  private heardAway(m: { away?: unknown }): void {
    const p = this.pairing;
    if (!p || p.id === 'pair' || m.away === undefined) return;
    const away = m.away === null ? null : validAway(m.away);
    if (m.away !== null && !away) return;
    if (away?.url === p.away?.url && away?.room === p.away?.room) return;
    const { away: _, ...rest } = p;
    this.pairing = away ? { ...rest, away } : rest;
    this.onAway?.(this.pairing);
  }

  // Sign in again with the new key at once: that is what tells the laptop to retire the QR code.
  private gotKey(m: { id?: unknown; key?: unknown }): void {
    const p = this.pairing;
    if (p?.id !== 'pair' || typeof m.id !== 'string' || !/^[0-9a-f]{12}$/.test(m.id) || typeof m.key !== 'string' || !/^[0-9a-f]{64}$/.test(m.key)) return;
    this.pairing = { url: p.url, id: m.id, key: m.key };
    this.onKey?.(this.pairing);
    const old = this.ws;
    this.failPending('Connection lost.');
    this.ws = null; // its late close event must not schedule another attempt
    old?.close();
    this.state.set('connecting');
    this.open();
  }

  private addSent(m: { id?: unknown; kind?: unknown; url?: unknown }): void {
    const id = m.id;
    if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id) || this.sent().some((x) => x.id === id)) return;
    const url = m.kind === 'link' ? webLink(m.url) : null;
    const item: SentItem | null = url ? { id, kind: 'link', url } : m.kind === 'text' ? { id, kind: 'text' } : null;
    if (item) this.sent.update((l) => [item, ...l].slice(0, 20));
  }

  // The link is gone (closed by either side, or silent for too long): drop it and schedule a new attempt.
  private lost(ws: WebSocket, wait?: number): void {
    if (this.ws !== ws || !this.pairing) return; // an old socket closing late must not fail commands on the new one
    this.leftRoad();
    this.failPending('Connection lost.');
    this.ws = null; // ignore this socket's own late close event
    ws.close();
    if (this.state() === 'online') this.offlineSince.set(Date.now());
    this.state.set('reconnecting');
    this.timer = setTimeout(() => this.open(), wait ?? this.backoff(this.attempt++));
  }
}
