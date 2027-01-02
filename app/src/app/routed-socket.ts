// One socket for Connection, whichever road it takes: home first, then the relay. The first to finish the encrypted
// handshake wins, which proves that it is the laptop at the other end.
import type { Pairing } from './protocol';
import { secureSocket } from './secure-socket';

export type Route = 'home' | 'away';
export type RoutedSocket = WebSocket & { readonly route: Route };

const RELAY_AFTER = 2500, GIVE_UP = 15_000;
type Closed = { code: number; reason: string };

export function routedSocket(p: Pairing, make: (route: Route) => WebSocket = (route) => secureSocket(p, undefined, route === 'away')): RoutedSocket {
  let won: WebSocket | null = null, route: Route = 'home', done = false;
  const trying = new Map<Route, WebSocket>();
  const closes: Partial<Record<Route, Closed>> = {};
  let later: ReturnType<typeof setTimeout> | null = null;

  const face = {
    onopen: null as ((e: Event) => void) | null,
    onmessage: null as ((e: MessageEvent) => void) | null,
    onclose: null as ((e: CloseEvent) => void) | null,
    onerror: null as ((e: Event) => void) | null,
    get route() { return route; },
    get readyState() { return won ? won.readyState : done ? 3 : 0; },
    get bufferedAmount() { return won?.bufferedAmount ?? 0; },
    send(message: string) {
      if (!won) throw new Error('Not connected yet.');
      won.send(message);
    },
    close() {
      done = true;
      stop();
      for (const s of trying.values()) s.close();
      trying.clear();
      won?.close();
    },
  };

  const stop = () => {
    if (later) clearTimeout(later);
    clearTimeout(limit);
    later = null;
  };
  // Nobody answered: the relay knows more about a laptop that is away than whatever has its address here.
  const failed = () => {
    done = true;
    stop();
    face.onclose?.((closes.away ?? closes.home ?? { code: 1006, reason: '' }) as CloseEvent);
  };

  const attempt = (kind: Route) => {
    if (done || won || trying.has(kind) || closes[kind]) return;
    const s = make(kind);
    trying.set(kind, s);
    s.onopen = (e) => {
      if (done || won) return s.close();
      won = s;
      route = kind;
      stop();
      for (const [other, o] of trying) if (other !== kind) o.close();
      trying.clear();
      face.onopen?.(e);
    };
    s.onmessage = (e) => { if (won === s) face.onmessage?.(e); };
    s.onerror = () => {};
    s.onclose = (e) => {
      if (done) return;
      if (won === s) return void face.onclose?.(e);
      if (won || trying.get(kind) !== s) return;
      trying.delete(kind);
      closes[kind] = { code: e?.code ?? 1006, reason: e?.reason ?? '' };
      if (kind === 'home' && p.away && !closes.away) attempt('away');
      else if (!trying.size) failed();
    };
  };

  const limit = setTimeout(() => {
    for (const s of trying.values()) s.close();
    trying.clear();
    if (!won) failed();
  }, GIVE_UP);
  attempt('home');
  if (p.away) later = setTimeout(() => attempt('away'), RELAY_AFTER);
  return face as unknown as RoutedSocket;
}
