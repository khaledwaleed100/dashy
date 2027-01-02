import { describe, it, expect, vi, afterEach } from 'vitest';
import { Connection, phoneModel } from './connection';

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(s: string) { this.sent.push(s); }
  close() { this.closed = true; this.onclose?.(); }
  open() { this.onopen?.(); }
  recv(o: unknown) { this.onmessage?.({ data: typeof o === 'string' ? o : JSON.stringify(o) }); }
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const mk = () => {
  FakeSocket.all = [];
  return new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0, 300);
};
const P = { url: 'ws://h:1', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' };
const stats = { type: 'stats', ts: 1, cpu: { load: 5 }, ram: { used: 1, total: 2 }, gpu: { load: 1, temp: 2 } };

describe('Connection', () => {
  it('sends hello on open and is online after ready', () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open();
    expect(JSON.parse(s.sent[0])).toEqual({ type: 'hello', can: ['xfer', 'link', 'sent', 'key'] });
    expect(c.state()).toBe('connecting');
    s.recv({ type: 'ready' });
    expect(c.state()).toBe('online');
  });
  it('keeps the feature list from ready, and forgets it with the pairing', () => {
    const c = mk(); c.connect(P);
    expect(c.features()).toBeNull();
    const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready', features: ['watch', 'alerts', 5] });
    expect(c.features()).toEqual(['watch', 'alerts']);
    s.recv({ type: 'ready' }); // an older laptop program says nothing
    expect(c.features()).toEqual([]);
    c.connect(P);
    expect(c.features()).toBeNull();
  });
  it('updates stats and ignores garbage', () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
    s.recv('garbage{'); s.recv({ type: 'wat' });
    expect(c.stats()).toBeNull();
    s.recv(stats);
    expect(c.stats()?.cpu.load).toBe(5);
  });
  it('keeps only the last 60 stats as history', () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
    for (let i = 0; i < 70; i++) s.recv({ ...stats, ts: i });
    expect(c.history().length).toBe(60);
    expect(c.history()[0].ts).toBe(10);
  });
  it('reconnects after close and goes online again', async () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
    s.onclose!();
    expect(c.state()).toBe('reconnecting');
    await tick();
    expect(FakeSocket.all.length).toBe(2);
    FakeSocket.all[1].open(); FakeSocket.all[1].recv({ type: 'ready' });
    expect(c.state()).toBe('online');
  });
  // anyone on a network can close a socket with "unauthorized" before proving anything
  it('a refusal before ready keeps the pairing, slows down and recovers', () => {
    vi.useFakeTimers();
    try {
      const c = mk(); c.connect(P);
      const s = FakeSocket.all[0]; s.open();
      s.onclose!({ code: 1008, reason: 'unauthorized' });
      expect(c.badCode()).toBe(true);
      expect(c.state()).toBe('reconnecting');
      vi.advanceTimersByTime(29_000);
      expect(FakeSocket.all.length).toBe(1);
      vi.advanceTimersByTime(1000);
      expect(FakeSocket.all.length).toBe(2);
      expect(c.badCode()).toBe(true); // still said while the next try is on its way
      FakeSocket.all[1].open(); FakeSocket.all[1].recv({ type: 'ready' });
      expect(c.badCode()).toBe(false);
      expect(c.state()).toBe('online');
      c.disconnect();
    } finally { vi.useRealTimers(); }
  });
  it('a refused pairing can be tried again at once', () => {
    const c = mk(); c.connect(P);
    FakeSocket.all[0].open();
    FakeSocket.all[0].onclose!({ code: 1008, reason: 'unauthorized' });
    c.retryNow();
    expect(FakeSocket.all.length).toBe(2);
    c.disconnect();
    expect(c.badCode()).toBe(false);
  });
  it('a login-timeout 1008 is not an old code: it reconnects', async () => {
    const c = mk(); c.connect(P);
    FakeSocket.all[0].open();
    FakeSocket.all[0].onclose!({ code: 1008, reason: 'hello timeout' });
    expect(c.badCode()).toBe(false);
    await tick();
    expect(FakeSocket.all.length).toBe(2);
  });
  it('keeps the laptop name from ready', () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open();
    s.recv({ type: 'ready', name: 'DESK' });
    expect(c.laptopName()).toBe('DESK');
    s.recv({ type: 'ready' });
    expect(c.laptopName()).toBeNull();
    s.recv({ type: 'ready', name: 'DESK' });
    c.disconnect();
    expect(c.laptopName()).toBeNull();
  });
  it('keeps the agent version from ready; older agents leave it null; connect and disconnect reset it', () => {
    const c = mk(); c.connect(P);
    expect(c.agentVersion()).toBeNull();
    const s = FakeSocket.all[0]; s.open();
    s.recv({ type: 'ready', name: 'DESK', version: '0.3.0' });
    expect(c.agentVersion()).toBe('0.3.0');
    s.recv({ type: 'ready' });
    expect(c.agentVersion()).toBeNull();
    s.recv({ type: 'ready', version: '0.3.0' });
    c.disconnect();
    expect(c.agentVersion()).toBeNull();
    c.connect(P);
    expect(c.agentVersion()).toBeNull();
  });
  it('disconnect stops retries', async () => {
    const c = mk(); c.connect(P);
    c.disconnect();
    await tick();
    expect(FakeSocket.all.length).toBe(1);
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(c.state()).toBe('idle');
  });

  describe('send', () => {
    const online = () => { const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' }); return { c, s }; };

    it('resolves with data when the matching result arrives', async () => {
      const { c, s } = online();
      const p = c.send('controls.get');
      const sent = JSON.parse(s.sent[1]);
      expect(sent).toMatchObject({ type: 'cmd', cmd: 'controls.get' });
      s.recv({ type: 'result', id: sent.id + 99, ok: true, data: 'other' }); // unrelated id is ignored
      s.recv({ type: 'result', id: sent.id, ok: true, data: { volume: 5 } });
      expect(await p).toEqual({ volume: 5 });
    });
    it('rejects with the laptop\'s error message', async () => {
      const { c, s } = online();
      const p = c.send('brightness.set', { level: 10 });
      s.recv({ type: 'result', id: JSON.parse(s.sent[1]).id, ok: false, error: 'No screen support' });
      await expect(p).rejects.toThrow('No screen support');
    });
    it('rejects immediately when not online', async () => {
      const c = mk();
      await expect(c.send('pc.lock')).rejects.toThrow(/Not connected/);
    });
    it('times out and rejects when the laptop never answers', async () => {
      const { c } = online();
      await expect(c.send('pc.lock')).rejects.toThrow(/too long/);
    });
    it('rejects pending commands if the connection drops', async () => {
      const { c, s } = online();
      const p = c.send('pc.lock');
      s.onclose!();
      await expect(p).rejects.toThrow(/Connection lost/);
    });
  });

  describe('sendFast', () => {
    it('sends the JSON while online, with no id and no pending entry', () => {
      const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 2 })).toBe(true);
      expect(JSON.parse(s.sent[1])).toEqual({ type: 'in', k: 'move', dx: 1, dy: 2 });
      expect((c as unknown as { pending: Map<number, unknown> }).pending.size).toBe(0);
    });
    it('returns false and sends nothing while not online', () => {
      const c = mk();
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 1 })).toBe(false);
      c.connect(P); const s = FakeSocket.all[0]; s.open();
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 1 })).toBe(false);
      expect(s.sent.length).toBe(1); // only the hello
    });
    it('drops move/scroll when the socket is backed up (over 64 KB buffered) but always sends buttons', () => {
      const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
      (s as unknown as { bufferedAmount: number }).bufferedAmount = 70000;
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 1 })).toBe(false);
      expect(c.sendFast({ type: 'in', k: 'scroll', dx: 0, dy: 1 })).toBe(false);
      expect(c.sendFast({ type: 'in', k: 'btn', b: 'left', down: false })).toBe(true);
      expect(s.sent.length).toBe(2); // hello + btn
      (s as unknown as { bufferedAmount: number }).bufferedAmount = 100;
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 1 })).toBe(true);
    });
    it('returns false when the socket is no longer open', () => {
      const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
      (s as unknown as { readyState: number }).readyState = 3;
      expect(c.sendFast({ type: 'in', k: 'move', dx: 1, dy: 1 })).toBe(false);
      expect(s.sent.length).toBe(1);
    });
  });

  describe('player messages', () => {
    const online = () => { const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' }); return { c, s }; };
    const track = { key: 'a|b|c', title: 'b', artist: 'a', album: 'c', playing: true, position: 3, duration: 200 };

    it('stores the song with its arrival time, then art and lyrics', () => {
      const { c, s } = online();
      s.recv({ type: 'nowPlaying', track });
      expect(c.track()?.title).toBe('b');
      expect(typeof c.track()?.at).toBe('number');
      s.recv({ type: 'art', key: 'a|b|c', data: 'data:img' });
      s.recv({ type: 'lyrics', key: 'a|b|c', synced: true, lines: [{ t: 1, text: 'Hi' }] });
      expect(c.art()).toEqual({ key: 'a|b|c', data: 'data:img' });
      expect(c.lyrics()?.lines?.length).toBe(1);
    });
    it('nothing playing clears the song', () => {
      const { c, s } = online();
      s.recv({ type: 'nowPlaying', track });
      s.recv({ type: 'nowPlaying', track: null });
      expect(c.track()).toBeNull();
    });
  });

  describe('clipboard messages', () => {
    const online = () => { const c = mk(); c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' }); return { c, s }; };
    const item = (id: number, text = 't') => ({ id, at: id, from: 'laptop', kind: 'text', text });

    it('clipList replaces, clipAdd puts newest first (no duplicates), clipDel removes', () => {
      const { c, s } = online();
      s.recv({ type: 'clipList', items: [item(2), item(1)] });
      expect(c.clips().map((i) => i.id)).toEqual([2, 1]);
      s.recv({ type: 'clipAdd', item: item(3) });
      s.recv({ type: 'clipAdd', item: item(3) });
      expect(c.clips().map((i) => i.id)).toEqual([3, 2, 1]);
      s.recv({ type: 'clipDel', id: 2 });
      expect(c.clips().map((i) => i.id)).toEqual([3, 1]);
    });
    it('stores a pushed ytAccount and clears it on disconnect', () => {
      const { c, s } = online();
      expect(c.ytAccount()).toBeNull();
      s.recv({ type: 'ytAccount', account: { signedIn: true, avatar: null, name: 'Sam' }, timedOut: false });
      expect(c.ytAccount()).toEqual({ account: { signedIn: true, avatar: null, name: 'Sam' }, timedOut: false });
      c.disconnect();
      expect(c.ytAccount()).toBeNull();
    });
    it('malformed clipboard messages are ignored', () => {
      const { c, s } = online();
      s.recv({ type: 'clipList', items: 'nope' }); s.recv({ type: 'clipAdd' }); s.recv({ type: 'clipDel', id: 'x' });
      expect(c.clips()).toEqual([]);
    });
  });

  describe('watchdog and retry', () => {
    afterEach(() => vi.useRealTimers());
    const online = (stale = 1000) => {
      FakeSocket.all = [];
      const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0, 300, stale);
      c.connect(P);
      const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
      return { c, s };
    };

    it('the old socket closing late does not fail a command on the new connection', async () => {
      vi.useFakeTimers();
      const { c, s } = online(1000);
      s.close = () => { s.closed = true; }; // a dead link: the browser reports the close much later
      vi.advanceTimersByTime(3000);
      const s2 = FakeSocket.all[1]; s2.open(); s2.recv({ type: 'ready' });
      let answer = 'pending';
      const done = c.send('file.begin').then(() => { answer = 'ok'; }, (e: Error) => { answer = e.message; });
      s.onclose?.();
      await Promise.resolve(); await Promise.resolve();
      expect(answer).toBe('pending');
      expect(c.state()).toBe('online');
      s2.recv({ type: 'result', id: JSON.parse(s2.sent.at(-1)!).id, ok: true });
      await done;
      expect(answer).toBe('ok');
      c.disconnect();
    });
    it('a connection that goes silent is dropped and re-established', () => {
      vi.useFakeTimers();
      const { c, s } = online(1000);
      vi.advanceTimersByTime(900); s.recv(stats);       // still talking: stays online
      vi.advanceTimersByTime(900);
      expect(c.state()).toBe('online');
      vi.advanceTimersByTime(2500);                     // silence beyond the limit
      expect(c.state()).toBe('reconnecting');
      vi.advanceTimersByTime(50);
      expect(FakeSocket.all.length).toBe(2);
      c.disconnect();
    });
    describe('slow commands', () => {
      const pendingCmd = (c: Connection, ms?: number) => { const p = c.send('clip.get', { id: 1 }, ms); p.catch(() => undefined); return p; };
      it('a pending long command survives silence beyond the stale limit, and its own timeout still fires', async () => {
        vi.useFakeTimers();
        const { c } = online(1000);
        const p = pendingCmd(c, 5000);
        const assertion = expect(p).rejects.toThrow('The laptop took too long to respond.');
        vi.advanceTimersByTime(4500);
        expect(c.state()).toBe('online');
        vi.advanceTimersByTime(600);
        await assertion;
        vi.advanceTimersByTime(1500);                 // nothing pending any more: the ordinary rule applies
        expect(c.state()).toBe('reconnecting');
        c.disconnect();
      });
      it('once the command settles an ordinary silent link drops at the stale limit', () => {
        vi.useFakeTimers();
        const { c, s } = online(1000);
        pendingCmd(c, 5000);
        vi.advanceTimersByTime(3000);
        const id = JSON.parse(s.sent[s.sent.length - 1]).id;
        s.recv({ type: 'result', id, ok: true, data: 1 });
        vi.advanceTimersByTime(900);
        expect(c.state()).toBe('online');
        vi.advanceTimersByTime(1500);
        expect(c.state()).toBe('reconnecting');
        c.disconnect();
      });
      it('ordinary commands (6 s default) keep the 8 s rule', () => {
        vi.useFakeTimers();
        FakeSocket.all = [];
        const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0, 6000, 8000);
        c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
        c.send('file.chunk', {}).catch(() => undefined);           // 6 s: below the stale limit
        vi.advanceTimersByTime(9100);
        expect(c.state()).toBe('reconnecting');
        c.disconnect();
      });
      it('two overlapping commands (6 s and 30 s): the link is held for the longer one only', () => {
        vi.useFakeTimers();
        FakeSocket.all = [];
        const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0, 6000, 8000);
        c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
        c.send('file.read', {}).catch(() => undefined);
        c.send('clip.get', {}, 30_000).catch(() => undefined);
        vi.advanceTimersByTime(20_000);
        expect(c.state()).toBe('online');
        vi.advanceTimersByTime(11_000);
        expect(c.state()).toBe('reconnecting');
        c.disconnect();
      });
    });
    describe('dead link with ordinary commands in flight', () => {
      const silent = (stale = 8000) => {
        FakeSocket.all = [];
        const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 60_000, 6000, stale);
        c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
        return c;
      };
      for (const every of [2000, 3000, 5000]) for (const offset of [0, 700, 1900]) {
        it(`a poll/tap every ${every} ms (start offset ${offset}) cannot keep a silent link alive`, () => {
          vi.useFakeTimers();
          const c = silent();
          vi.advanceTimersByTime(offset);
          let dropped = -1;
          for (let t = 0; t < 40_000 && dropped < 0; t += every) {
            if (c.state() === 'online') c.send('tasks.list').catch(() => undefined);
            vi.advanceTimersByTime(every);
            if (c.state() !== 'online') dropped = t + every + offset;
          }
          expect(dropped).toBeGreaterThan(0);
          expect(dropped).toBeLessThanOrEqual(8000 + 1000 + every + offset); // the 8 s rule (+ one watchdog tick) still fires
          c.disconnect();
        });
      }
      it('a 30 s command holds a silent link until its own deadline, then it drops', () => {
        vi.useFakeTimers();
        const c = silent();
        c.send('clip.get', {}, 30_000).catch(() => undefined);
        vi.advanceTimersByTime(29_000);
        expect(c.state()).toBe('online');
        vi.advanceTimersByTime(2500);
        expect(c.state()).toBe('reconnecting');
        c.disconnect();
      });
    });
    it('wake: reconnects at once after a long silence, leaves a live link and a fresh attempt alone', () => {
      vi.useFakeTimers();
      const c = mk(); c.connect(P);
      FakeSocket.all[0].open(); FakeSocket.all[0].recv({ type: 'ready' });
      vi.setSystemTime(Date.now() + 2000); c.wake();
      expect(FakeSocket.all.length).toBe(1);
      vi.setSystemTime(Date.now() + 60_000); c.wake(); // frozen: no timer ran
      expect(FakeSocket.all.length).toBe(2);
      expect(c.state()).toBe('connecting');
      c.wake(); // resume and visibility both tell
      expect(FakeSocket.all.length).toBe(2);
      vi.runOnlyPendingTimers();
      expect(FakeSocket.all.length).toBe(2);
      c.disconnect();
    });
    it('retryNow reconnects immediately instead of waiting out the backoff', () => {
      vi.useFakeTimers();
      FakeSocket.all = [];
      const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 60_000, 300, 1000);
      c.connect(P);
      FakeSocket.all[0].onclose!();                     // failed; next try is a minute away
      expect(FakeSocket.all.length).toBe(1);
      c.retryNow();
      expect(FakeSocket.all.length).toBe(2);
      c.disconnect();
    });
    it('offlineSince is set when the link is lost and moves on each loss', () => {
      vi.useFakeTimers(); vi.setSystemTime(10_000);
      const { c, s } = online(100_000);
      vi.setSystemTime(25_000); s.onclose!();
      expect(c.offlineSince()).toBe(25_000);
      c.disconnect();
    });
    it('send can take a longer deadline for slow commands', async () => {
      FakeSocket.all = [];
      const c = new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0, 50);
      c.connect(P); const s = FakeSocket.all[0]; s.open(); s.recv({ type: 'ready' });
      const p = c.send('pc.boost', undefined, 2000);
      await new Promise((r) => setTimeout(r, 150));     // well past the default 50 ms
      s.recv({ type: 'result', id: JSON.parse(s.sent[1]).id, ok: true, data: { freed: 9 } });
      expect(await p).toEqual({ freed: 9 });
      c.disconnect();
    });
  });
});

describe('phoneModel', () => {
  it('reads the model Android puts in the browser name, and nothing else', () => {
    expect(phoneModel('Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36')).toBe('SM-S918B');
    expect(phoneModel('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36')).toBe('Pixel 7');
    expect(phoneModel('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36')).toBeUndefined();
    expect(phoneModel('Mozilla/5.0 (X11; Linux x86_64)')).toBeUndefined();
  });
});

describe('Connection away from home', () => {
  const P = { url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'a'.repeat(64) };
  const AWAY = { url: 'wss://relay.example', room: 'b'.repeat(64) };
  type S = { route?: string; readyState: number; bufferedAmount: number; sent: string[]; closed: boolean; onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onclose: ((e?: unknown) => void) | null; send(s: string): void; close(): void };
  let socks: S[] = [], probes: S[] = [];
  const fake = (route?: string): S => ({ route, readyState: 1, bufferedAmount: 0, sent: [], closed: false, onopen: null, onmessage: null, onclose: null, send(s) { this.sent.push(s); }, close() { this.closed = true; } });
  let road = 'away';
  const mk = () => new Connection(() => { const s = fake(road); socks.push(s); return s as unknown as WebSocket; }, () => 10, 6000, 8000,
    () => { const s = fake(); probes.push(s); return s as unknown as WebSocket; });
  const online = (c: Connection, extra: object = {}) => {
    c.connect({ ...P, away: AWAY });
    const s = socks.at(-1)!;
    s.onopen!();
    s.onmessage!({ data: JSON.stringify({ type: 'ready', ...extra }) });
    return s;
  };
  const said = (s: S) => s.sent.map((m) => JSON.parse(m));
  beforeEach(() => { socks = []; probes = []; road = 'away'; vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it('says which road it is on, and away it says it is still there every 2 s', () => {
    const c = mk(), s = online(c);
    expect(c.route()).toBe('away');
    vi.advanceTimersByTime(4000);
    expect(said(s).filter((m) => m.type === 'ping').length).toBe(2);
    c.disconnect();
    vi.advanceTimersByTime(10_000);
    expect(said(s).filter((m) => m.type === 'ping').length).toBe(2);
  });

  it('at home it sends no pings and never looks elsewhere', () => {
    road = 'home';
    const c = mk(), s = online(c);
    vi.advanceTimersByTime(7000);
    expect(c.route()).toBe('home');
    expect(said(s).filter((m) => m.type === 'ping')).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(probes).toEqual([]);
    c.disconnect();
  });

  it('waits longer away before calling the link dead', () => {
    const c = mk(); online(c);
    vi.advanceTimersByTime(14_000);
    expect(c.state()).toBe('online');
    vi.advanceTimersByTime(2500);
    expect(c.state()).not.toBe('online');
    c.disconnect();
  });

  it('moves are added up to about 30 a second; a button sends what is waiting first', () => {
    const c = mk(), s = online(c);
    for (let i = 0; i < 5; i++) expect(c.sendFast({ type: 'in', k: 'move', dx: 2, dy: 1 })).toBe(true);
    c.sendFast({ type: 'in', k: 'btn', b: 'left', down: true });
    expect(said(s).filter((m) => m.type === 'in')).toEqual([{ type: 'in', k: 'move', dx: 10, dy: 5 }, { type: 'in', k: 'btn', b: 'left', down: true }]);
    c.sendFast({ type: 'in', k: 'scroll', dx: 0, dy: 3 });
    c.sendFast({ type: 'in', k: 'scroll', dx: 0, dy: 3 });
    vi.advanceTimersByTime(40);
    expect(said(s).at(-1)).toEqual({ type: 'in', k: 'scroll', dx: 0, dy: 6 });
    c.disconnect();
  });

  it('looks for home every 30 s, and moves back when it answers', () => {
    const c = mk(), s = online(c);
    const alive = setInterval(() => s.onmessage!({ data: '{"type":"stats"}' }), 3000);
    vi.advanceTimersByTime(30_000);
    expect(probes.length).toBe(1);
    vi.advanceTimersByTime(5000); // no answer: let go of it
    expect(probes[0].closed).toBe(true);
    vi.advanceTimersByTime(25_000);
    road = 'home';
    probes[1].onopen!();
    expect(probes[1].closed).toBe(true);
    expect(s.closed).toBe(true);
    const next = socks.at(-1)!;
    next.onopen!(); next.onmessage!({ data: '{"type":"ready"}' });
    expect(c.route()).toBe('home');
    expect(c.state()).toBe('online');
    clearInterval(alive);
    c.disconnect();
  });

  it('keeps the relay the laptop names, and drops it when the laptop says none', () => {
    const c = mk();
    const saved: unknown[] = [];
    c.onAway = (p) => saved.push(p.away);
    road = 'home';
    c.connect(P);
    const s = socks.at(-1)!;
    s.onopen!();
    s.onmessage!({ data: JSON.stringify({ type: 'ready', away: AWAY }) });
    s.onmessage!({ data: JSON.stringify({ type: 'ready', away: AWAY }) });
    s.onmessage!({ data: JSON.stringify({ type: 'ready' }) }); // an older laptop says nothing
    s.onmessage!({ data: JSON.stringify({ type: 'ready', away: null }) });
    s.onmessage!({ data: JSON.stringify({ type: 'ready', away: { url: 'ws://evil', room: 'x' } }) });
    expect(saved).toEqual([AWAY, undefined]);
    c.disconnect();
  });

  it('says why away is not getting through', () => {
    const c = mk();
    c.connect({ ...P, away: AWAY });
    socks[0].onclose!({ code: 4004, reason: 'away' });
    expect(c.awayProblem()).toBe('off');
    vi.advanceTimersByTime(20);
    socks[1].onclose!({ code: 4029, reason: 'away' });
    expect(c.awayProblem()).toBe('limit');
    vi.advanceTimersByTime(40_000);
    const s = socks.at(-1)!;
    s.onopen!(); s.onmessage!({ data: '{"type":"ready"}' });
    expect(c.awayProblem()).toBeNull();
    c.disconnect();
  });
});
