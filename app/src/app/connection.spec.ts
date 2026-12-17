import { describe, it, expect } from 'vitest';
import { Connection } from './connection';

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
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
  return new Connection((u) => new FakeSocket(u) as unknown as WebSocket, () => 0);
};
const P = { url: 'ws://h:1', token: 't' };
const stats = { type: 'stats', ts: 1, cpu: { load: 5 }, ram: { used: 1, total: 2 }, gpu: { load: 1, temp: 2 } };

describe('Connection', () => {
  it('sends hello on open and is online after ready', () => {
    const c = mk(); c.connect(P);
    const s = FakeSocket.all[0]; s.open();
    expect(JSON.parse(s.sent[0])).toEqual({ type: 'hello', token: 't' });
    expect(c.state()).toBe('connecting');
    s.recv({ type: 'ready' });
    expect(c.state()).toBe('online');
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
  it('disconnect stops retries', async () => {
    const c = mk(); c.connect(P);
    c.disconnect();
    await tick();
    expect(FakeSocket.all.length).toBe(1);
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(c.state()).toBe('idle');
  });
});
