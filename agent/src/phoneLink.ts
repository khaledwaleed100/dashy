// What the laptop pushes to phones besides the live dashboard: which of the new things each connection can do,
// links and text sent to the phone (kept in memory for 10 minutes), and "Ring my phone".
import { randomBytes } from 'node:crypto';
import { parseWebLink } from './links.ts';
import type { ServerMsg } from './protocol.ts';

export const SENT_MSG = { link: "That isn't a web link.", gone: "That isn't there any more.", text: 'That text is too large to send.' } as const;
const KEEP_MS = 600_000, MAX_SENT = 20, MAX_TEXT = 100_000, RING_MS = 60_000, FOUND_MS = 10_000;

export type Conn = { kind: 'app' | 'watch'; can: string[]; device?: string; name?: string };
export type SentItem = { kind: 'text'; text: string } | { kind: 'link'; url: string };
export type RingState = 'off' | 'ringing' | 'found';

export function createPhoneLink(o: { send(conn: unknown, m: ServerMsg): void; now?: () => number }) {
  const now = o.now ?? Date.now;
  const conns = new Map<unknown, Conn>();
  const sent: { id: string; at: number; item: SentItem; had: Set<string> }[] = [];
  let ringing: { id: string; until: number } | null = null, foundUntil = 0;

  const newId = () => randomBytes(12).toString('hex');
  const fresh = () => { while (sent.length && (now() - sent[0].at > KEEP_MS || sent.length > MAX_SENT)) sent.shift(); return sent; };
  const msg = (s: { id: string; item: SentItem }): ServerMsg => (s.item.kind === 'link' ? { type: 'sent', id: s.id, kind: 'link', url: s.item.url } : { type: 'sent', id: s.id, kind: 'text' });
  const each = (ability: string, fn: (conn: unknown, c: Conn) => void) => { for (const [conn, c] of conns) if (c.can.includes(ability)) fn(conn, c); };
  const push = (item: SentItem): string => {
    const s = { id: newId(), at: now(), item, had: new Set<string>() };
    sent.push(s); fresh();
    each('sent', (conn, c) => { if (c.kind === 'watch' && c.device) s.had.add(c.device); o.send(conn, msg(s)); });
    return s.id;
  };
  const ringId = () => (ringing && now() < ringing.until ? ringing.id : null);
  const ringWatchers = (m: ServerMsg) => each('ring', (conn, c) => { if (c.kind === 'watch') o.send(conn, m); });

  return {
    join(conn: unknown, c: Conn): void {
      conns.set(conn, c);
      // A watcher that comes (back) gets what was sent while it was away, once, so it notifies once.
      // The app gets all of the last 10 minutes each time, so what a notification was about is there when it is tapped.
      if (!c.can.includes('sent')) return;
      for (const s of fresh()) {
        if (c.kind === 'watch' && c.device) { if (s.had.has(c.device)) continue; s.had.add(c.device); }
        o.send(conn, msg(s));
      }
    },
    leave(conn: unknown): void { conns.delete(conn); },
    // offers and their end: to every connection that can receive files
    announce(m: ServerMsg): void { each('xfer', (conn) => o.send(conn, m)); },
    count(ability: string): { able: number; phones: number; watchers: number } {
      let able = 0, phones = 0, watchers = 0;
      for (const c of conns.values()) { if (c.can.includes(ability)) able++; if (c.kind === 'app') phones++; else watchers++; }
      return { able, phones, watchers };
    },
    // phones there only through their background service, and the name when it is just one
    background(): { count: number; name: string } {
      const w = [...conns.values()].filter((c) => c.kind === 'watch');
      return { count: w.length, name: w.length === 1 ? w[0].name ?? '' : '' };
    },
    sendLink(url: unknown): string {
      const href = parseWebLink(url);
      if (!href) throw new Error(SENT_MSG.link);
      return push({ kind: 'link', url: href });
    },
    sendText(text: string): string {
      if (typeof text !== 'string' || text.length < 1 || text.length > MAX_TEXT) throw new Error(SENT_MSG.text);
      return push({ kind: 'text', text });
    },
    get(id: unknown): SentItem {
      const s = fresh().find((x) => x.id === id);
      if (!s) throw new Error(SENT_MSG.gone);
      return s.item;
    },
    ring(on: boolean): void {
      const id = ringId();
      if (on) {
        if (id) return;
        ringing = { id: newId(), until: now() + RING_MS }; foundUntil = 0;
        ringWatchers({ type: 'ring', id: ringing.id, seconds: RING_MS / 1000 });
      } else {
        ringing = null; foundUntil = 0;
        if (id) ringWatchers({ type: 'ringStop', id });
      }
    },
    ringState(): RingState { return ringId() ? 'ringing' : now() < foundUntil ? 'found' : 'off'; },
    found(id: unknown): void {
      if (typeof id !== 'string' || id !== ringId()) return;
      ringing = null; foundUntil = now() + FOUND_MS;
      ringWatchers({ type: 'ringStop', id }); // other phones stop too
    },
    clear(): void { sent.length = 0; ringing = null; foundUntil = 0; }, // a new pairing code
  };
}
export type PhoneLink = ReturnType<typeof createPhoneLink>;
