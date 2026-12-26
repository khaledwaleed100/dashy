import { afterEach, describe, expect, it, vi } from 'vitest';
import { probePairing, type ProbeStep } from './pair-probe';

class FakeSocket {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  send(s: string) { this.sent.push(s); }
  close() { this.closed = true; }
}
const P = { url: 'ws://h:1', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' };
const run = (opts = {}) => {
  const ws = new FakeSocket();
  const steps: ProbeStep[] = [];
  const result = probePairing(P, (s) => steps.push(s), { socketFactory: () => ws as unknown as WebSocket, ...opts });
  return { ws, steps, result };
};

describe('probePairing', () => {
  afterEach(() => vi.useRealTimers());

  it('reports opening → checking → done and returns the laptop name', async () => {
    const { ws, steps, result } = run();
    expect(steps).toEqual(['opening']);
    ws.onopen!();
    expect(JSON.parse(ws.sent[0])).toEqual({ type: 'hello' });
    ws.onmessage!({ data: JSON.stringify({ type: 'ready', name: 'DESKTOP-1' }) });
    expect(await result).toEqual({ ok: true, name: 'DESKTOP-1' });
    expect(steps).toEqual(['opening', 'checking', 'done']);
  });

  it('name is null from an older agent', async () => {
    const { ws, result } = run();
    ws.onopen!();
    ws.onmessage!({ data: '{"type":"ready"}' });
    expect(await result).toEqual({ ok: true, name: null });
  });

  it('unreachable when the socket does not open within 8 s', async () => {
    vi.useFakeTimers();
    const { ws, result } = run();
    vi.advanceTimersByTime(7999);
    ws.onopen = ws.onopen; // still waiting
    vi.advanceTimersByTime(1);
    expect(await result).toEqual({ ok: false, reason: 'unreachable' });
    expect(ws.closed).toBe(true);
  });

  it('unreachable when the socket closes before it opens', async () => {
    const { ws, result } = run();
    ws.onclose!({ code: 1006, reason: '' });
    expect(await result).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('badCode on a 1008 close with reason "unauthorized" before ready', async () => {
    const { ws, result } = run();
    ws.onopen!();
    ws.onclose!({ code: 1008, reason: 'unauthorized' });
    expect(await result).toEqual({ ok: false, reason: 'badCode' });
  });

  it('other on a 1008 close with another reason (login timeout)', async () => {
    const { ws, result } = run();
    ws.onopen!();
    ws.onclose!({ code: 1008, reason: 'hello timeout' });
    expect(await result).toEqual({ ok: false, reason: 'other' });
  });

  it('other when ready never comes', async () => {
    vi.useFakeTimers();
    const { ws, result } = run();
    ws.onopen!();
    vi.advanceTimersByTime(6000);
    expect(await result).toEqual({ ok: false, reason: 'other' });
  });

  it('always closes its socket', async () => {
    const a = run(); a.ws.onopen!(); a.ws.onmessage!({ data: '{"type":"ready"}' }); await a.result;
    expect(a.ws.closed).toBe(true);
    const b = run(); b.ws.onopen!(); b.ws.onclose!({ code: 1008, reason: 'unauthorized' }); await b.result;
    expect(b.ws.closed).toBe(true);
  });
});
