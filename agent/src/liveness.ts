// Decides whether a signed-in phone socket is still there. It is alive if it answered a ping or sent anything, OR if bytes keep arriving
// on it (a big upload queues the browser's pong behind the data, so a busy socket can be silent for seconds while clearly alive).
// Dead only after deadMs of none of those.
export function createLiveness(deadMs: number, now: () => number = Date.now) {
  const seen = new Map<unknown, { at: number; bytes: number }>();
  return {
    add(s: unknown, bytes = 0) { seen.set(s, { at: now(), bytes }); },
    heard(s: unknown) { const v = seen.get(s); if (v) v.at = now(); },
    remove(s: unknown) { seen.delete(s); },
    /** Call once per heartbeat with the socket's current byte count; false means it has been silent for more than deadMs. */
    alive(s: unknown, bytes = 0): boolean {
      const v = seen.get(s);
      if (!v) return true;
      if (bytes > v.bytes) { v.bytes = bytes; v.at = now(); }
      return now() - v.at <= deadMs;
    },
  };
}
