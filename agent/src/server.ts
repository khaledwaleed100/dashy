import { WebSocketServer, WebSocket } from 'ws';
import { fakeStats } from './fakeStats.ts';
import { createClipboardHub, memoryClipFiles, noClipboard, type ClipboardHub, type ClipFiles, type ClipSource } from './clipboard.ts';
import { createDispatcher, fakeControls } from './controls.ts';
import type { InputHub } from './input.ts';
import { createLyricsFetcher } from './lyrics.ts';
import { createMediaHub, noMedia, type MediaSource } from './mediaHub.ts';
import { parseClientMsg, type Cmd, type CmdArgs, type Lyrics, type NowPlaying, type ServerMsg, type Stats } from './protocol.ts';

export type ServerOpts = { port: number; info?: { name: string; version: string }; token: string; intervalMs?: number; helloTimeoutMs?: number; getStats?: () => Promise<Stats> | Stats; dispatch?: (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; media?: MediaSource; lyrics?: (t: NowPlaying) => Promise<Lyrics | null>; clipboard?: ClipSource; clipFiles?: ClipFiles; clipReadTimeoutMs?: number; timeouts?: { normalMs?: number; slowMs?: number; perCommandMs?: Partial<Record<Cmd, number>> }; dispatchFor?: (clipboard: ClipboardHub) => (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; input?: InputHub };

const SLOW_COMMANDS = new Set<Cmd>(['pc.boost']); // trimming every app's memory takes many seconds on a real laptop
// Commands with their own limit. Each is shorter than what the phone waits (setBrowser 15 s, signin 20 s, clip.get 30 s), so the laptop's own message always arrives first.
export const COMMAND_TIMEOUTS_MS: Partial<Record<Cmd, number>> = { 'yt.setBrowser': 12_000, 'yt.signin': 15_000, 'clip.get': 25_000, 'apps.list': 15_000, 'apps.icons': 15_000, 'apps.open': 15_000 };
const MAX_AUTHED_MESSAGE = 16_000_000; // clipboard pictures; before login only 4 KB is accepted

export function startServer(o: ServerOpts): Promise<{ port: number; close(): Promise<void>; phones(): number; broadcast(m: ServerMsg): void }> {
  const { token, intervalMs = 1000, helloTimeoutMs = 3000, getStats = fakeStats, media = noMedia, lyrics = createLyricsFetcher(), clipboard = noClipboard } = o;
  const { normalMs = 5000, slowMs = 35_000, perCommandMs = COMMAND_TIMEOUTS_MS } = o.timeouts ?? {};
  const limitFor = (cmd: Cmd) => perCommandMs[cmd] ?? (SLOW_COMMANDS.has(cmd) ? slowMs : normalMs);
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: o.port, maxPayload: MAX_AUTHED_MESSAGE });
    const authed = new Set<WebSocket>();
    const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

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

    wss.on('error', (e: NodeJS.ErrnoException) => { clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick); reject(e.code === 'EADDRINUSE' ? new Error('PORT_IN_USE') : e); });
    wss.on('connection', (ws) => {
      const timer = setTimeout(() => ws.close(1008, 'hello timeout'), helloTimeoutMs);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clearTimeout(timer);
        const was = authed.delete(ws);
        if (was && authed.size === 0 && o.input) Promise.resolve().then(() => o.input!.release()).catch((e) => console.warn(`[${new Date().toLocaleTimeString()}] input release failed: ${(e as Error).message}`)); // the last phone left: nothing may stay held down
      });
      ws.on('message', async (data, isBinary) => {
        const msg = isBinary ? null : parseClientMsg(data.toString(), authed.has(ws) ? MAX_AUTHED_MESSAGE : 4096);
        if (authed.has(ws)) {
          if (msg?.type === 'in') { if (data.toString().length > 4096) return; try { o.input?.fast(msg, ws); } catch { /* a bad move never hurts the connection */ } return; }
          if (msg?.type !== 'cmd') return;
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
        authed.add(ws);
        send(ws, { type: 'ready', ...(o.info ? { name: o.info.name, version: o.info.version } : {}) });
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
        close: () => new Promise<void>((r) => {
          clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick);
          wss.clients.forEach((c) => c.terminate());
          wss.close(() => r());
        }),
      });
    });
  });
}
