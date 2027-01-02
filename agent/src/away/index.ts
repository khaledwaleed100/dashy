// "Use away from home": off until turned on. While it is on, the laptop keeps one connection out to the relay.
import { randomBytes } from 'node:crypto';
import type { Config } from '../config.ts';
import type { Keyring } from '../phones.ts';
import { startAwayClient, type AwayStatus } from './client.ts';
import type { RelayedSocket } from './virtualSocket.ts';
import { awayTokens, guestToken, hashToken } from './tokens.ts';

export const RELAY = 'wss://rabtix.k-waleed-sh.workers.dev';

// Only a secure address; plain ws is for a relay on this same computer (tests).
export function relayUrl(text: string | undefined): string | null {
  try {
    const u = new URL(text ?? RELAY);
    const ok = u.protocol === 'wss:' || (u.protocol === 'ws:' && u.hostname === '127.0.0.1');
    return ok && u.hostname && u.pathname === '/' && !u.search && !u.username ? `${u.protocol}//${u.host}` : null;
  } catch { return null; }
}

export function createAway(o: { config: Config; save(c: Config): void; keys: Keyring; adopt(s: RelayedSocket): void; retryMs?: number }) {
  let client: ReturnType<typeof startAwayClient> | null = null, room = '', state: AwayStatus = 'off';
  const stop = () => { client?.stop(); client = null; room = ''; state = 'off'; };
  const start = () => {
    const away = o.config.away;
    if (!away?.on) return stop();
    const url = relayUrl(o.config.relay);
    if (!url) { stop(); state = 'unreachable'; return; }
    const t = awayTokens(away.secret);
    if (client && room === t.room) return client.refresh();
    stop();
    room = t.room;
    client = startAwayClient({
      url, host: t.host, room: t.room, adopt: o.adopt, retryMs: o.retryMs,
      hashes: () => o.keys.confirmedKeys().map((k) => hashToken(guestToken(k))),
      onStatus: (s) => { state = s; },
    });
  };
  return {
    start,
    /** After phones or the code changed: a new code has a new secret, so this moves to a new room. */
    refresh: start,
    stop,
    status: (): AwayStatus => state,
    /** What a signed-in phone is told, to find this laptop from away; null while off. */
    info(): { url: string; room: string } | null {
      const away = o.config.away, url = relayUrl(o.config.relay);
      return away?.on && url ? { url, room: awayTokens(away.secret).room } : null;
    },
    /** Saved, or not changed at all. */
    set(change: { on?: boolean; ask?: boolean }) {
      const was = o.config.away;
      o.config.away = { on: false, ask: false, secret: randomBytes(32).toString('hex'), ...was, ...change };
      try { o.save(o.config); } catch (e) { o.config.away = was; throw e; }
      start();
    },
  };
}
