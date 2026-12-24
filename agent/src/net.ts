// Network speed from the byte counters of the connections that have a gateway (the helper's 'net' op).
type Counter = { id: string; rx: number; tx: number };
export type NetRate = { rx: number; tx: number }; // bytes a second

const good = (v: unknown): v is Counter => {
  const c = v as Partial<Counter> | null;
  return !!c && typeof c.id === 'string' && Number.isFinite(c.rx) && Number.isFinite(c.tx);
};

export function createNetRate(read: () => Promise<unknown>, now: () => number = Date.now): () => Promise<NetRate> {
  let before = new Map<string, Counter>(), at = 0;
  return async () => {
    const raw = await read(); // PowerShell sends one connection as a bare object, and none as null
    const list = (Array.isArray(raw) ? raw : [raw]).filter(good), t = now(), seconds = (t - at) / 1000;
    let best: NetRate = { rx: 0, tx: 0 };
    // A VPN's traffic also passes through the Wi-Fi it runs over: take the busiest, never the sum.
    if (seconds > 0) for (const c of list) {
      const was = before.get(c.id);
      if (!was || c.rx < was.rx || c.tx < was.tx) continue; // new, or it started counting again
      const rate = { rx: (c.rx - was.rx) / seconds, tx: (c.tx - was.tx) / seconds };
      if (rate.rx + rate.tx > best.rx + best.tx) best = rate;
    }
    before = new Map(list.map((c) => [c.id, c]));
    at = t;
    return best;
  };
}
