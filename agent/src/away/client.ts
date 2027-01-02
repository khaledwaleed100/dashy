// The laptop's side of the relay: one outgoing connection that carries the phones that are away.
import { WebSocket } from 'ws';
import { RelayedSocket } from './virtualSocket.ts';

export type AwayStatus = 'off' | 'connecting' | 'ready' | 'limit' | 'unreachable';
const DAY_LIMIT = 4029, MAX_PHONES = 8;
const PING = 25_000, DEAD = 60_000, LONGEST = 60_000, LIMIT_WAIT = 30 * 60_000;

export type AwayClientOpts = {
  url: string; host: string; room: string;
  hashes(): string[]; // of the tokens of the phones that may come
  adopt(socket: RelayedSocket): void;
  onStatus?(s: AwayStatus): void;
  retryMs?: number;
};

export function startAwayClient(o: AwayClientOpts): { refresh(): void; stop(): void } {
  const first = o.retryMs ?? 2000;
  let ws: WebSocket | null = null, timer: NodeJS.Timeout | undefined, beat: NodeJS.Timeout | undefined;
  let wait = first, stopped = false, limited = false;
  const phones = new Map<number, RelayedSocket>();
  const status = (s: AwayStatus) => o.onStatus?.(s);
  const dropAll = () => { for (const p of phones.values()) p.ended(); phones.clear(); };
  const allow = () => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'allow', hashes: o.hashes() })); };

  const open = () => {
    if (stopped) return;
    if (!limited) status('connecting');
    // TLS is checked as usual; the token goes in a header, never in the address
    const mine = ws = new WebSocket(`${o.url}/away/${o.room}`, ['rabtix', o.host], { handshakeTimeout: 10_000, maxPayload: 70_001 });
    let heard = Date.now();
    mine.on('open', () => {
      allow();
      beat = setInterval(() => {
        if (Date.now() - heard > DEAD) return mine.terminate(); // gone without a word, as after sleep
        mine.send('ping');
      }, PING);
      beat.unref();
    });
    mine.on('message', (data: Buffer, isBinary) => {
      heard = Date.now();
      if (ws !== mine) return;
      if (isBinary) return void phones.get(data[0])?.emit('message', data.subarray(1), true);
      const text = data.toString();
      if (text === 'pong') return;
      let m: { t?: string; n?: number; code?: number };
      try { m = JSON.parse(text) ?? {}; } catch { return; }
      if (m.t === 'bye' && m.code === DAY_LIMIT) { limited = true; status('limit'); mine.close(); return; }
      if (typeof m.n !== 'number' || !Number.isInteger(m.n) || m.n < 1 || m.n > 255) return;
      if (m.t === 'close') { phones.get(m.n)?.ended(); phones.delete(m.n); }
      else if (m.t === 'open' && phones.size < MAX_PHONES) {
        phones.get(m.n)?.ended();
        const p = new RelayedSocket(mine, m.n);
        phones.set(m.n, p);
        p.once('close', () => { if (phones.get(m.n!) === p) phones.delete(m.n!); });
        o.adopt(p);
      }
    });
    // the relay says nothing on success: ready once it has answered a ping
    mine.on('open', () => mine.send('ping'));
    mine.once('message', (d, isBinary) => { if (!isBinary && d.toString() === 'pong') { limited = false; wait = first; status('ready'); } });
    mine.on('error', () => {}); // 'close' always follows
    mine.on('close', () => {
      clearInterval(beat);
      dropAll();
      if (stopped || ws !== mine) return;
      if (!limited) status('unreachable');
      timer = setTimeout(open, limited ? LIMIT_WAIT : wait);
      timer.unref();
      wait = Math.min(wait * 2, LONGEST);
    });
  };

  open();
  return {
    refresh: allow,
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(beat);
      dropAll();
      ws?.close();
      status('off');
    },
  };
}
