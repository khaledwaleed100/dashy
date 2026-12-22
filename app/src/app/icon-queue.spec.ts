import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { iconQueue } from './icon-queue';

const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `id${from + i}`);

describe('iconQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps one request in flight and fills batches of 24 from what is still needed', async () => {
    let inflight = 0, peak = 0;
    const sent: string[][] = [];
    const q = iconQueue({
      send: async (b) => { inflight++; peak = Math.max(peak, inflight); sent.push(b); await new Promise((r) => setTimeout(r, 10)); inflight--; return Object.fromEntries(b.map((i) => [i, null])); },
      onGot: () => {},
    });
    q.want(ids(10)); q.want(ids(30)); q.want(ids(60)); // a fling: three effect runs while the first request is out
    await vi.advanceTimersByTimeAsync(100);
    expect(peak).toBe(1);
    expect(sent[0]).toHaveLength(10);
    expect(sent.slice(1).every((b) => b.length <= 24)).toBe(true);
    expect(sent.flat().sort()).toEqual([...new Set(sent.flat())].sort()); // never twice
    expect(new Set(sent.flat()).size).toBe(60);
  });

  it('puts failed ids back, retries later, and gives up after 2 tries', async () => {
    const send = vi.fn(async (_b: string[]) => { throw new Error('down'); });
    const q = iconQueue({ send, onGot: () => {} });
    q.want(['a', 'b']);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    q.want(['a', 'b']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps data: images and turns anything else into null; answered ids are not asked again', async () => {
    const got: Record<string, string | null>[] = [];
    const send = vi.fn(async (b: string[]) => Object.fromEntries(b.map((i) => [i, i === 'a' ? 'data:image/png;base64,AA' : 'javascript:x'])));
    const q = iconQueue({ send, onGot: (m) => got.push(m) });
    q.want(['a', 'b']);
    await vi.advanceTimersByTimeAsync(0);
    q.want(['a', 'b']);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(got).toEqual([{ a: 'data:image/png;base64,AA', b: null }]);
  });

  it('stop() ends it quietly', async () => {
    const onGot = vi.fn();
    const q = iconQueue({ send: async () => ({ a: null }), onGot });
    q.want(['a']); q.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(onGot).not.toHaveBeenCalled();
  });
});
