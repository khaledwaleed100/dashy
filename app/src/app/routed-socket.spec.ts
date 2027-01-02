import { routedSocket, type Route } from './routed-socket';

class Fake {
  readyState = 0; bufferedAmount = 0; sent: string[] = []; closed = false;
  onopen: ((e?: unknown) => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: unknown) => void) | null = null; onerror: ((e?: unknown) => void) | null = null;
  send(s: string) { this.sent.push(s); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  drop(code = 1006, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
}

describe('routedSocket: home first, then through the relay', () => {
  const P = { url: 'ws://192.168.1.5:8787', id: '0123456789ab', key: 'a'.repeat(64), away: { url: 'wss://relay.example', room: 'b'.repeat(64) } };
  const make = (p = P) => {
    const made: Partial<Record<Route, Fake>> = {};
    const s = routedSocket(p, (route) => (made[route] = new Fake()) as unknown as WebSocket);
    const seen: string[] = [];
    let closed: { code?: number; reason?: string } | null = null;
    s.onopen = () => seen.push('open');
    s.onmessage = (e) => seen.push(e.data as string);
    s.onclose = (e) => { closed = e; };
    return { s, made, seen, closed: () => closed };
  };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('at home it never goes near the relay', () => {
    const t = make();
    t.made.home!.open();
    vi.advanceTimersByTime(60_000);
    expect(t.made.away).toBeUndefined();
    expect(t.s.route).toBe('home');
    expect(t.seen).toEqual(['open']);
    t.s.send('hi');
    expect(t.made.home!.sent).toEqual(['hi']);
  });

  it('tries the relay when home has not answered in 2.5 s, and the first to answer wins', () => {
    const t = make();
    vi.advanceTimersByTime(2400);
    expect(t.made.away).toBeUndefined();
    vi.advanceTimersByTime(100);
    t.made.away!.open();
    expect(t.s.route).toBe('away');
    expect(t.made.home!.closed).toBe(true);
    t.made.away!.onmessage!({ data: 'x' });
    t.made.home!.drop(); // late news from the loser
    expect(t.seen).toEqual(['open', 'x']);
    expect(t.closed()).toBeNull();
    expect(t.s.readyState).toBe(1);
  });

  it('tries the relay at once when home fails fast', () => {
    const t = make();
    t.made.home!.drop();
    expect(t.made.away).toBeDefined();
    expect(t.closed()).toBeNull();
  });

  it('with both failed, says what the relay said', () => {
    const t = make();
    t.made.home!.drop(1008, 'unauthorized'); // could be any machine on that network
    t.made.away!.drop(4004, 'away');
    expect(t.closed()).toEqual({ code: 4004, reason: 'away' });
  });

  it('without a relay it is the home connection alone', () => {
    const t = make({ url: P.url, id: P.id, key: P.key } as typeof P);
    t.made.home!.drop(1008, 'unauthorized');
    expect(t.made.away).toBeUndefined();
    expect(t.closed()).toEqual({ code: 1008, reason: 'unauthorized' });
  });

  it('gives up after 15 s of silence from both', () => {
    const t = make();
    vi.advanceTimersByTime(15_000);
    expect(t.closed()).not.toBeNull();
    expect(t.made.home!.closed && t.made.away!.closed).toBe(true);
  });

  it('closing it closes whatever is being tried, and opens nothing more', () => {
    const t = make();
    t.s.close();
    vi.advanceTimersByTime(60_000);
    expect(t.made.home!.closed).toBe(true);
    expect(t.made.away).toBeUndefined();
    expect(t.closed()).toBeNull();
  });
});
