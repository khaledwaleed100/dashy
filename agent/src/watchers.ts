// The quiet "watch" connections: a phone's background service, told about alerts and now and then how the laptop is doing.
// They are kept apart from ordinary phones: their own set, their own slow ping, and nothing they send does anything.
import { WebSocket } from 'ws';
import type { Reading } from './collect.ts';
import { createLiveness } from './liveness.ts';
import type { Alert, ServerMsg, WatchStatus } from './protocol.ts';
import { stamp } from './log.ts';

const MAX_WATCHERS = 5, MAX_MESSAGES = 20, PER = 60_000;
const HANDOFF = 1_000; // how long alert() waits for a watcher that isn't taking it
const STALE = 2 * 60_000;

export type WatchOpts = { missed(since: number): Alert[]; status(): WatchStatus; pingMs?: number; deadMs?: number; statusMs?: number };

// From the latest reading. An old one (the laptop slept, or readings stopped) says nothing about now.
export function statusOf(r: Reading | null, now: number): WatchStatus {
  if (!r || Math.abs(now - r.t) > STALE) return { cpu: null, temp: null, battery: null, plugged: null };
  const temps = [r.cpuTemp, r.gpuTemp].filter((t): t is number => t !== null);
  return { cpu: r.cpu, temp: temps.length ? Math.max(...temps) : null, battery: r.battery?.percent ?? null, plugged: r.battery?.plugged ?? null };
}

export function createWatchers(o: WatchOpts & { send: (ws: WebSocket, m: ServerMsg, done?: () => void) => void; bytesOf: (ws: WebSocket) => number }) {
  const { send, bytesOf, pingMs = 120_000, deadMs = 360_000, statusMs = 120_000 } = o;
  const watching = new Map<WebSocket, { device?: string; said: number[] }>(); // said: when its recent messages came
  const live = createLiveness(deadMs);
  const drop = (ws: WebSocket) => { watching.delete(ws); live.remove(ws); };
  const complain = (what: string, e: unknown) => console.warn(`${stamp()} ${what}: ${(e as Error)?.message ?? e}`);
  const status = (): ServerMsg | null => {
    try { return { type: 'status', ...o.status() }; } catch (e) { complain('could not tell a watcher the status', e); return null; }
  };

  const beat = setInterval(() => {
    for (const ws of watching.keys()) {
      if (!live.alive(ws, bytesOf(ws))) { drop(ws); ws.terminate(); continue; }
      try { ws.ping(); } catch { /* socket already going away */ }
    }
  }, pingMs);
  const report = setInterval(() => {
    if (!watching.size) return;
    const m = status();
    if (m) for (const ws of watching.keys()) send(ws, m);
  }, statusMs);
  beat.unref(); report.unref();

  return {
    // Sends ready, what was missed (oldest first) and the status, then counts the socket in. All in one go, with nothing
    // awaited, so an alert raised meanwhile can neither slip between them nor arrive twice.
    join(ws: WebSocket, ready: ServerMsg, since?: number, device?: string): void {
      // the same phone coming back: its old connection is likely dead and must not take up a place
      if (device !== undefined) for (const [old, w] of watching) if (w.device === device) { drop(old); old.close(1000, 'replaced'); }
      if (watching.size >= MAX_WATCHERS) return ws.close(1013, 'too many');
      send(ws, ready);
      if (since !== undefined) {
        try { for (const a of o.missed(since)) send(ws, { type: 'alert', ...a }); } catch (e) { complain('could not send the missed alerts', e); }
      }
      const m = status();
      if (m) send(ws, m);
      watching.set(ws, { device, said: [] });
      live.add(ws, bytesOf(ws));
    },
    heard(ws: WebSocket): void { live.heard(ws); },
    // Nothing a watcher says is acted on or answered.
    message(ws: WebSocket): void {
      const w = watching.get(ws);
      if (!w) return;
      live.heard(ws);
      const now = Date.now();
      w.said = w.said.filter((t) => now - t < PER);
      w.said.push(now);
      if (w.said.length > MAX_MESSAGES) { drop(ws); ws.close(1008, 'too many messages'); }
    },
    remove: drop,
    // Resolves once every watcher's copy has been handed to the network (or its connection has gone), or after 1 s.
    alert(a: Alert): Promise<void> {
      const sent = [...watching.keys()].map((ws) => new Promise<void>((r) => send(ws, { type: 'alert', ...a }, r)));
      if (!sent.length) return Promise.resolve();
      let limit: NodeJS.Timeout | undefined;
      return Promise.race([Promise.all(sent), new Promise((r) => { limit = setTimeout(r, HANDOFF); })]).then(() => clearTimeout(limit));
    },
    close(): void {
      clearInterval(beat); clearInterval(report);
      for (const ws of watching.keys()) live.remove(ws);
      watching.clear();
    },
  };
}
