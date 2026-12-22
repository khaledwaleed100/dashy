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
      // outgoing progress counts too: a big file.read reply on weak Wi-Fi is slow but moving (bytes written grow, or the send queue shrinks)
      // Only while a send is actually queued (buffered > 0): the agent's own pings and stats are small and always accepted by the OS even for a dead phone, so plain bytesWritten growth is no sign of life.
      const sending = v.buffered > 0 || buffered > 0;
      if (bytes > v.bytes || (sending && written > v.written) || (v.buffered > 0 && buffered < v.buffered)) v.at = now();
      v.bytes = bytes; v.written = written; v.buffered = buffered;
      return now() - v.at <= deadMs;
    },
  };
}
