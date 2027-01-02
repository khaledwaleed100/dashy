// The relay's rules, with nothing of Cloudflare in them (worker.ts does that part). One room is one laptop.
// The relay forwards what is already encrypted between the phone and the laptop: it holds no key that opens it.
//
// Who is who: the room's name is SHA-256 of the laptop's token, so only that laptop can be its host. A phone gets in
// only while the laptop is there, and only with a token whose hash the laptop has listed.

export const CLOSE = { notAllowed: 4001, noHost: 4004, full: 4008, tooBig: 4009, limit: 4029 } as const;
export const LIMITS = { phones: 2, frame: 70_000, messagesPerDay: 2_000_000, bytesPerDay: 2_000_000_000, listed: 8 };

// What is remembered about a connection. Kept on the socket, so it survives the relay going to sleep.
export type Att =
  | { role: 'none' }
  | { role: 'host'; allow: string[] | null; next: number } // allow: null until the laptop has said who may come
  | { role: 'phone'; n: number; hash: string };
export type Conn = { att(): Att; save(a: Att): void; send(data: string | Uint8Array): void; close(code: number, reason: string): void };
export type Usage = { day: string; messages: number; bytes: number };

const HEX = /^[0-9a-f]{64}$/;

async function hashOf(token: string): Promise<string> {
  const bytes = Uint8Array.from(token.match(/../g)!, (b) => parseInt(b, 16));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function createRoom(o: { conns(): Conn[]; usage: Usage; now?: () => number }) {
  const now = o.now ?? Date.now;
  const today = () => {
    const day = new Date(now()).toISOString().slice(0, 10);
    if (o.usage.day !== day) Object.assign(o.usage, { day, messages: 0, bytes: 0 });
    return o.usage;
  };
  const spent = () => { const u = today(); return u.messages >= LIMITS.messagesPerDay || u.bytes >= LIMITS.bytesPerDay; };

  const host = () => o.conns().find((c) => c.att().role === 'host');
  const phones = () => o.conns().filter((c) => c.att().role === 'phone');
  // Closed by us: forgotten at once, so its late "gone" says nothing.
  // A refusal is said in words first: a close can take seconds to arrive, and the other side acts on this at once.
  const drop = (c: Conn, code: number, reason: string) => {
    c.save({ role: 'none' });
    if (code >= 4000) c.send(JSON.stringify({ t: 'bye', code }));
    c.close(code, reason);
  };
  const tell = (m: object) => host()?.send(JSON.stringify(m));
  const dropPhone = (c: Conn, code: number, reason: string) => {
    const a = c.att();
    drop(c, code, reason);
    if (a.role === 'phone') tell({ t: 'close', n: a.n });
  };

  return {
    async join(c: Conn, room: string, token: string): Promise<void> {
      if (!HEX.test(token) || !HEX.test(room)) return drop(c, CLOSE.notAllowed, 'not allowed');
      const hash = await hashOf(token);
      if (spent()) return drop(c, CLOSE.limit, 'day limit');
      if (hash === room) {
        const old = host();
        if (old) drop(old, 1000, 'replaced');
        for (const p of phones()) drop(p, CLOSE.noHost, 'laptop reconnected');
        return c.save({ role: 'host', allow: null, next: 1 });
      }
      const h = host(), a = h?.att();
      if (!h || a?.role !== 'host' || !a.allow) return drop(c, CLOSE.noHost, 'laptop not there');
      if (!a.allow.includes(hash)) return drop(c, CLOSE.notAllowed, 'not allowed');
      for (const p of phones()) { const b = p.att(); if (b.role === 'phone' && b.hash === hash) dropPhone(p, 1000, 'replaced'); }
      const used = phones().map((p) => { const b = p.att(); return b.role === 'phone' ? b.n : 0; });
      if (used.length >= LIMITS.phones) return drop(c, CLOSE.full, 'full');
      let n = a.next;
      while (used.includes(n)) n = (n % 255) + 1;
      h.save({ ...a, next: (n % 255) + 1 });
      c.save({ role: 'phone', n, hash });
      tell({ t: 'open', n });
    },

    message(c: Conn, data: string | Uint8Array): void {
      const a = c.att();
      if (a.role === 'none') return;
      if (data === 'ping') return c.send('pong');
      if (typeof data !== 'string') {
        if (data.length > LIMITS.frame + (a.role === 'host' ? 1 : 0)) {
          return a.role === 'host' ? drop(c, CLOSE.tooBig, 'too big') : dropPhone(c, CLOSE.tooBig, 'too big');
        }
        if (spent()) {
          for (const x of o.conns()) if (x.att().role !== 'none') drop(x, CLOSE.limit, 'day limit');
          return;
        }
        const u = today();
        u.messages++; u.bytes += data.length;
        if (a.role === 'phone') {
          const out = new Uint8Array(data.length + 1);
          out[0] = a.n; out.set(data, 1);
          return host()?.send(out);
        }
        const to = phones().find((p) => { const b = p.att(); return b.role === 'phone' && b.n === data[0]; });
        return to?.send(data.subarray(1));
      }
      if (a.role === 'phone') return dropPhone(c, CLOSE.notAllowed, 'not allowed');
      let m: { t?: unknown; hashes?: unknown; n?: unknown; code?: unknown };
      try { m = JSON.parse(data) ?? {}; } catch { return; }
      if (m.t === 'allow' && Array.isArray(m.hashes)) {
        const allow = m.hashes.filter((h): h is string => typeof h === 'string' && HEX.test(h)).slice(0, LIMITS.listed);
        c.save({ ...a, allow });
        for (const p of phones()) { const b = p.att(); if (b.role === 'phone' && !allow.includes(b.hash)) dropPhone(p, CLOSE.notAllowed, 'removed'); }
      } else if (m.t === 'close') {
        const p = phones().find((x) => { const b = x.att(); return b.role === 'phone' && b.n === m.n; });
        const code = m.code === 1008 || m.code === 1009 ? m.code : 1000;
        if (p) drop(p, code, code === 1008 ? 'unauthorized' : '');
      }
    },

    /** The other side closed it. */
    gone(c: Conn): void {
      const a = c.att();
      c.save({ role: 'none' });
      if (a.role === 'phone') tell({ t: 'close', n: a.n });
      if (a.role === 'host') for (const p of phones()) drop(p, CLOSE.noHost, 'laptop not there');
    },
  };
}
