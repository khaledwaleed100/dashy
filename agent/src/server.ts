import { WebSocketServer, WebSocket } from 'ws';
import { fakeStats } from './fakeStats.ts';
import { createClipboardHub, memoryClipFiles, noClipboard, type ClipboardHub, type ClipFiles, type ClipSource } from './clipboard.ts';
import { createDispatcher, fakeControls } from './controls.ts';
import type { InputHub } from './input.ts';
import { createLiveness } from './liveness.ts';
import { createLyricsFetcher } from './lyrics.ts';
import { createMediaHub, noMedia, type MediaSource } from './mediaHub.ts';
import { parseClientMsg, type Alert, type Cmd, type CmdArgs, type Lyrics, type NowPlaying, type ServerMsg, type Stats } from './protocol.ts';
import { createWatchers, statusOf, type WatchOpts } from './watchers.ts';

export type ServerOpts = { port: number; info?: { name: string; version: string }; token: string; intervalMs?: number; helloTimeoutMs?: number; getStats?: () => Promise<Stats> | Stats; dispatch?: (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; media?: MediaSource; lyrics?: (t: NowPlaying) => Promise<Lyrics | null>; clipboard?: ClipSource; clipFiles?: ClipFiles; clipReadTimeoutMs?: number; timeouts?: { normalMs?: number; slowMs?: number; perCommandMs?: Partial<Record<Cmd, number>> }; dispatchFor?: (clipboard: ClipboardHub) => (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; input?: InputHub; heartbeat?: { pingMs?: number; deadMs?: number }; watch?: WatchOpts };

const SLOW_COMMANDS = new Set<Cmd>(['pc.boost']); // trimming every app's memory takes many seconds on a real laptop
// Commands with their own limit. Each is shorter than what the phone waits (setBrowser 15 s, signin 20 s, clip.get 30 s), so the laptop's own message always arrives first.
export const COMMAND_TIMEOUTS_MS: Partial<Record<Cmd, number>> = { 'yt.setBrowser': 12_000, 'yt.signin': 15_000, 'clip.get': 25_000, 'apps.list': 15_000, 'apps.icons': 15_000, 'apps.open': 15_000, 'screen.list': 10_000, 'screen.peek': 10_000 };
// Start with Windows runs a PowerShell that compiles a little C#: slow on a busy laptop.
const STARTUP_TIMEOUTS_MS: Partial<Record<Cmd, number>> = { 'startup.get': 12_000, 'startup.set': 12_000 };
const MAX_AUTHED_MESSAGE = 16_000_000; // clipboard pictures; before login only 4 KB is accepted
const FEATURES = ['watch', 'history', 'alerts'];

export function startServer(o: ServerOpts): Promise<{ port: number; close(): Promise<void>; phones(): number; broadcast(m: ServerMsg): void; alert(a: Alert): Promise<void>; rekey(token: string): void }> {
  let { token } = o; // rekey() replaces it
  const { intervalMs = 1000, helloTimeoutMs = 3000, getStats = fakeStats, media = noMedia, lyrics = createLyricsFetcher(), clipboard = noClipboard } = o;
  const { normalMs = 5000, slowMs = 35_000, perCommandMs = COMMAND_TIMEOUTS_MS } = o.timeouts ?? {};
  const { pingMs = 2000, deadMs = 5000 } = o.heartbeat ?? {}; // a phone whose Wi-Fi died is noticed within deadMs (a browser answers pings by itself)
  const limitFor = (cmd: Cmd) => perCommandMs[cmd] ?? STARTUP_TIMEOUTS_MS[cmd] ?? (SLOW_COMMANDS.has(cmd) ? slowMs : normalMs);
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: o.port, maxPayload: MAX_AUTHED_MESSAGE });
    const authed = new Set<WebSocket>();
    const live = createLiveness(deadMs); // answered a ping, sent something, or bytes are still arriving
    const sockOf = (ws: WebSocket) => (ws as unknown as { _socket?: { bytesRead?: number; bytesWritten?: number } })._socket;
    const bytesOf = (ws: WebSocket): number => sockOf(ws)?.bytesRead ?? 0;
    const writtenOf = (ws: WebSocket): number => sockOf(ws)?.bytesWritten ?? 0;
    const held = new Map<WebSocket, Set<string>>(); // mouse buttons each signed-in socket pressed and has not let go
    const releaseInput = () => { held.clear(); Promise.resolve().then(() => o.input!.release()).catch((e) => console.warn(`[${new Date().toLocaleTimeString()}] input release failed: ${(e as Error).message}`)); };
    // Every message to a phone goes through ONE queue per socket, so frames never interleave. A message over FRAGMENT bytes is sent as
    // fragments, each from the previous one's send callback: pings and pongs travel between fragments (a healthy phone on a slow link
    // answers while a 16 MB clipboard picture is still arriving) and the liveness counters advance per fragment.
    // Trade-off: stats / now-playing messages wait behind a big reply instead of overtaking it. A socket that closes drops the rest of its queue.
    const FRAGMENT = 262_144;
    const MAX_QUEUED = 64_000_000; // a phone that never reads must not make the agent hold gigabytes: past this it is dropped (its close releases held buttons)
    type Queued = { buf: Buffer; done?: () => void }; // done: handed to the network, or given up on
    const outq = new WeakMap<WebSocket, { q: Queued[]; busy: boolean; bytes: number }>();
    const send = (ws: WebSocket, m: ServerMsg, done?: () => void) => {
      if (ws.readyState !== WebSocket.OPEN) return done?.();
      let st = outq.get(ws);
      if (!st) outq.set(ws, st = { q: [], busy: false, bytes: 0 });
      const buf = Buffer.from(JSON.stringify(m));
      st.q.push({ buf, done }); st.bytes += buf.length;
      const discard = () => { st.q.splice(0).forEach((x) => x.done?.()); st.bytes = 0; };
      if (st.bytes > MAX_QUEUED) { discard(); ws.terminate(); return; }
      if (st.busy) return;
      st.busy = true;
      const stop = (x?: Queued) => { x?.done?.(); discard(); st.busy = false; };
      const pump = (x?: Queued, i = 0): void => {
        x ??= st.q.shift();
        if (x && i === 0) st.bytes -= x.buf.length;
        if (!x || ws.readyState !== WebSocket.OPEN) return stop(x);
        const it = x, b = it.buf, end = i + FRAGMENT, fin = end >= b.length;
        try {
          ws.send(fin && i === 0 ? b : b.subarray(i, end), { binary: false, fin }, (err) => { if (err) return stop(it); if (!fin) return pump(it, end); it.done?.(); pump(); });
        } catch { stop(it); }
      };
      pump();
    };

    const watchers = createWatchers({ missed: () => [], status: () => statusOf(null, 0), ...o.watch, send, bytesOf });

    const hub = createMediaHub({ source: media, lyrics, emit: (m) => authed.forEach((ws) => send(ws, m)) });
    const clipFiles = o.clipFiles ?? memoryClipFiles().files; // picture files; in memory unless the laptop provides a temp folder
    const clip = createClipboardHub({ source: clipboard, files: clipFiles, emit: (m) => authed.forEach((ws) => send(ws, m)), readTimeoutMs: o.clipReadTimeoutMs, log: (m) => console.warn(`[${new Date().toLocaleTimeString()}] ${m}`) });
    const dispatch = o.dispatchFor ? o.dispatchFor(clip) : (o.dispatch ?? createDispatcher(fakeControls(), { clipboard: clip, input: o.input }));
    let clipBusy = false;
    const clipTick = setInterval(async () => {
      if (clipBusy || authed.size === 0) return;
      clipBusy = true;
      try { await clip.poll(); } catch { /* clipboard locked by another app: retried next second */ } finally { clipBusy = false; }
    }, intervalMs);

    let mediaBusy = false;
    const mediaTick = setInterval(async () => {
      if (mediaBusy || authed.size === 0) return;
      mediaBusy = true;
      try { await hub.poll(); } finally { mediaBusy = false; }
    }, intervalMs);

    let busy = false; // skip a tick rather than pile up if a reading is slow
    const tick = setInterval(async () => {
      if (busy || authed.size === 0) return;
      busy = true;
      try {
        const m: ServerMsg = { type: 'stats', ...(await getStats()) };
        authed.forEach((ws) => send(ws, m));
      } catch (e) {
        console.error('stats failed:', (e as Error).message);
      } finally {
        busy = false;
      }
    }, intervalMs);

    const beat = setInterval(() => {
      for (const ws of authed) {
        if (!live.alive(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount)) { ws.terminate(); continue; } // its 'close' releases whatever it held
        try { ws.ping(); } catch { /* socket already going away */ }
      }
    }, pingMs);
    beat.unref();

    wss.on('error', (e: NodeJS.ErrnoException) => { clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick); clearInterval(beat); watchers.close(); reject(e.code === 'EADDRINUSE' ? new Error('PORT_IN_USE') : e); });
    wss.on('connection', (ws) => {
      const timer = setTimeout(() => ws.close(1008, 'hello timeout'), helloTimeoutMs);
      ws.on('error', () => ws.terminate());
      let watching = false; // stays true once said, so a watcher turned away or replaced can't log in again as a phone
      ws.on('close', () => {
        clearTimeout(timer);
        watchers.remove(ws);
        const was = authed.delete(ws);
        live.remove(ws);
        const mine = held.get(ws); held.delete(ws);
        // the last phone left, or this one still held a button (its phone may already be reconnected on a new socket): nothing may stay held down
        if (was && o.input && (authed.size === 0 || (mine && mine.size > 0))) releaseInput();
      });
      ws.on('pong', () => { if (authed.has(ws)) live.heard(ws); else watchers.heard(ws); });
      ws.on('ping', () => watchers.heard(ws));
      ws.on('message', async (data, isBinary) => {
        if (watching) return watchers.message(ws);
        const msg = isBinary ? null : parseClientMsg(data.toString(), authed.has(ws) ? MAX_AUTHED_MESSAGE : 4096);
        if (authed.has(ws)) {
          live.heard(ws);
          if (msg?.type === 'in') {
            if (data.toString().length > 4096) return;
            if (msg.k === 'btn') { let h = held.get(ws); if (!h) held.set(ws, h = new Set()); if (msg.down) h.add(msg.b); else h.delete(msg.b); }
            try { o.input?.fast(msg, ws); } catch { /* a bad move never hurts the connection */ }
            return;
          }
          if (msg?.type !== 'cmd') return;
          if (msg.cmd === 'input.release') held.clear(); // everything is let go, whichever phone pressed it
          try {
            const result = await Promise.race([
              dispatch(msg.cmd, msg.args),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('The laptop took too long to respond.')), limitFor(msg.cmd)).unref()),
            ]);
            send(ws, { type: 'result', id: msg.id, ok: true, data: result });
          } catch (e) {
            console.error(`[${new Date().toLocaleTimeString()}] ${msg.cmd} failed: ${(e as Error).message}`); // visible in the Dashy window for troubleshooting
            send(ws, { type: 'result', id: msg.id, ok: false, error: (e as Error).message });
          }
          return;
        }
        if (msg?.type !== 'hello' || msg.token !== token) return ws.close(1008, 'unauthorized');
        clearTimeout(timer);
        const ready: ServerMsg = { type: 'ready', ...(o.info ? { name: o.info.name, version: o.info.version } : {}), ...(o.watch ? { features: FEATURES } : {}) };
        if (msg.role === 'watch') { watching = true; return watchers.join(ws, ready, msg.since, msg.device); }
        authed.add(ws);
        live.add(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount);
        send(ws, ready);
        hub.snapshot().forEach((m) => send(ws, m)); // late joiners get the current song at once
        send(ws, clip.snapshot());
      });
    });
    wss.on('listening', () => {
      // only once we own the port: a second agent that fails with PORT_IN_USE must not delete the running agent's pictures
      clipFiles.clearAll().catch((e) => console.error('clipboard clean-up failed:', (e as Error).message)); // pictures left from an earlier run
      resolve({
        port: (wss.address() as { port: number }).port,
        phones: () => authed.size,
        broadcast: (m: ServerMsg) => authed.forEach((ws) => send(ws, m)),
        alert: (a: Alert) => watchers.alert(a), // to watchers only
        // A new pairing code: every phone and watcher is cut off at once, and only the new token gets in.
        rekey: (next: string) => {
          token = next;
          for (const ws of wss.clients) { watchers.remove(ws); authed.delete(ws); ws.terminate(); }
          if (o.input) releaseInput();
        },
        close: () => new Promise<void>((r) => {
          clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick); clearInterval(beat);
          watchers.close();
          wss.clients.forEach((c) => c.terminate());
          wss.close(() => r());
        }),
      });
    });
  });
}
