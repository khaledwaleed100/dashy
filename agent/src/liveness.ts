// Decides whether a signed-in phone socket is still there. It is alive if it answered a ping or sent anything, OR if bytes keep arriving
// on it (a big upload queues the browser's pong behind the data, so a busy socket can be silent for seconds while clearly alive).
// Dead only after deadMs of none of those.
export function createLiveness(deadMs: number, now: () => number = Date.now) {
  const seen = new Map<unknown, { at: number; bytes: number; written: number; buffered: number }>();
  return {
    add(s: unknown, bytes = 0, written = 0, buffered = 0) { seen.set(s, { at: now(), bytes, written, buffered }); },
    heard(s: unknown) { const v = seen.get(s); if (v) v.at = now(); },
    remove(s: unknown) { seen.delete(s); },
    /** Call once per heartbeat with the socket's current byte count; false means it has been silent for more than deadMs. */
    alive(s: unknown, bytes = 0, written = 0, buffered = 0): boolean {
      const v = seen.get(s);
      if (!v) return true;
      // Life = bytes arriving, OR bytes COMPLETELY handed to the OS (written minus still queued: node's bytesWritten also counts
      // the queue, so our own pings/stats to a stalled peer would otherwise look like progress), OR the send queue shrinking.
      const done = written - buffered, prevDone = v.written - v.buffered;
      // completed bytes only count while a backlog existed: small pings/stats the OS accepts into an empty queue prove nothing (the peer may be gone)
      if (bytes > v.bytes || (done > prevDone && (v.buffered > 0 || buffered > 0)) || buffered < v.buffered) v.at = now();
      v.bytes = bytes; v.written = written; v.buffered = buffered;
      return now() - v.at <= deadMs;
    },
  };
}
