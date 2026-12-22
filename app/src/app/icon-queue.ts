// One apps.icons request in flight at a time. Ids wanted while it runs wait their turn, in batches of up to `batch`;
// a failed batch is retried later (at most `maxTries` per id), then given up so a broken laptop isn't asked forever.
export type IconQueueOpts = {
  send(ids: string[]): Promise<unknown>;
  onGot(icons: Record<string, string | null>): void;
  batch?: number;
  maxTries?: number;
  retryMs?: number;
};

export function iconQueue(o: IconQueueOpts) {
  const { send, onGot, batch = 24, maxTries = 2, retryMs = 2000 } = o;
  const pending = new Set<string>();
  const finished = new Set<string>(); // answered, or given up
  const tries = new Map<string, number>();
  let current: string[] = [];
  let running = false;
  let dead = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function pump(): Promise<void> {
    if (running || dead) return;
    running = true;
    try {
      for (;;) {
        const ids = current.filter((id) => pending.has(id)).slice(0, batch);
        if (!ids.length || dead) return;
        let got: unknown;
        try { got = await send(ids); } catch { got = undefined; }
        if (dead) return;
        if (got && typeof got === 'object') {
          const clean: Record<string, string | null> = {};
          for (const [k, v] of Object.entries(got)) clean[k] = typeof v === 'string' && v.startsWith('data:image/') ? v : null;
          for (const id of ids) { pending.delete(id); finished.add(id); }
          onGot(clean);
        } else {
          for (const id of ids) {
            const n = (tries.get(id) ?? 0) + 1;
            tries.set(id, n);
            if (n >= maxTries) { pending.delete(id); finished.add(id); }
          }
          if (ids.some((id) => pending.has(id))) { timer = setTimeout(() => { timer = null; void pump(); }, retryMs); return; }
        }
      }
    } finally { running = false; }
  }

  return {
    /** The ids that matter right now (visible ones first); anything already answered or given up is skipped. */
    want(ids: string[]): void {
      current = ids;
      for (const id of ids) if (!finished.has(id)) pending.add(id);
      if (!timer) void pump();
    },
    stop(): void { dead = true; if (timer) clearTimeout(timer); timer = null; },
  };
}
