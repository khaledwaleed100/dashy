import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Connection } from './connection';
import { CONNECTION, Session } from './session';
import { OLD_LAPTOP } from './pairing';
import { FILES_PLUGIN } from './native/files';
import { WATCH_PLUGIN } from './watch';

const SECRET = 'a'.repeat(64), KEY = 'b'.repeat(64), ID = '0123456789ab';

class Sock {
  sent: string[] = []; closed = false; readyState = 1;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror = null;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  recv(o: unknown) { this.onmessage!({ data: JSON.stringify(o) }); }
}

describe('a phone’s own key', () => {
  const socks: { s: Sock; id: string; key: string }[] = [];
  const set = vi.fn().mockResolvedValue(undefined), clear = vi.fn().mockResolvedValue(undefined);
  const make = () => {
    const conn = new Connection((_u, p) => { const s = new Sock(); socks.push({ s, id: p.id, key: p.key }); return s as unknown as WebSocket; });
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: conn },
      { provide: FILES_PLUGIN, useValue: { setPairing: set, clearPairing: clear, pushed: vi.fn().mockResolvedValue(undefined) } }, { provide: WATCH_PLUGIN, useValue: null }] });
    return { conn, session: TestBed.inject(Session) };
  };
  beforeEach(() => { localStorage.clear(); socks.length = 0; set.mockClear(); clear.mockClear(); });

  it('replaces the QR secret: saved, signed in again with it, and only it reaches the Android services', async () => {
    const { conn, session } = make();
    session.pairWith({ url: 'ws://h:1', id: 'pair', key: SECRET }, 'DESK');
    const first = socks[0].s;
    first.onopen!();
    first.recv({ type: 'ready' });
    await Promise.resolve();
    expect(set).not.toHaveBeenCalled();
    const before = session.pairingId();
    first.recv({ type: 'key', id: ID, key: KEY });
    await vi.waitFor(() => expect(set).toHaveBeenCalled());
    expect(set.mock.calls[0][0]).toEqual({ url: 'ws://h:1', id: ID, key: KEY, name: 'DESK' });
    expect(JSON.parse(localStorage.getItem('pairing')!)).toEqual({ url: 'ws://h:1', id: ID, key: KEY });
    expect(first.closed).toBe(true);
    expect([socks[1].id, socks[1].key]).toEqual([ID, KEY]);
    expect(session.pairingId()).toBe(before); // the same laptop: nothing on screen is thrown away
    expect(clear).not.toHaveBeenCalled();
    conn.disconnect();
  });

  it('ignores a new key once it has one, and a badly formed one', () => {
    const { conn } = make();
    conn.connect({ url: 'ws://h:1', id: ID, key: KEY });
    socks[0].s.onopen!();
    socks[0].s.recv({ type: 'key', id: 'ffffffffffff', key: SECRET });
    conn.connect({ url: 'ws://h:1', id: 'pair', key: SECRET });
    socks[1].s.onopen!();
    socks[1].s.recv({ type: 'key', id: ID, key: 'short' });
    expect(socks.length).toBe(2);
    conn.disconnect();
  });

  it('says what to do about a pairing saved before encryption', () => {
    localStorage.setItem('pairing', '{"url":"ws://h:1","token":"old"}');
    const { session } = make();
    expect(session.paired()).toBe(false);
    expect(session.error()).toBe(OLD_LAPTOP);
    expect(localStorage.getItem('pairing')).toBeNull();
    expect(socks.length).toBe(0);
  });
});
