import { WebSocketServer, WebSocket } from 'ws';
import { fakeStats } from './fakeStats.ts';
import { createDispatcher, fakeControls } from './controls.ts';
import { createLyricsFetcher } from './lyrics.ts';
import { createMediaHub, noMedia, type MediaSource } from './mediaHub.ts';
import { parseClientMsg, type Cmd, type CmdArgs, type Lyrics, type NowPlaying, type ServerMsg, type Stats } from './protocol.ts';

export type ServerOpts = { port: number; token: string; intervalMs?: number; helloTimeoutMs?: number; getStats?: () => Promise<Stats> | Stats; dispatch?: (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; media?: MediaSource; lyrics?: (t: NowPlaying) => Promise<Lyrics | null> };

export function startServer(o: ServerOpts): Promise<{ port: number; close(): Promise<void> }> {
  const { token, intervalMs = 1000, helloTimeoutMs = 3000, getStats = fakeStats, dispatch = createDispatcher(fakeControls()), media = noMedia, lyrics = createLyricsFetcher() } = o;
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: o.port, maxPayload: 4096 });
    const authed = new Set<WebSocket>();
    const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

    const hub = createMediaHub({ source: media, lyrics, emit: (m) => authed.forEach((ws) => send(ws, m)) });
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

    wss.on('error', (e: NodeJS.ErrnoException) => { clearInterval(tick); clearInterval(mediaTick); reject(e.code === 'EADDRINUSE' ? new Error('PORT_IN_USE') : e); });
    wss.on('connection', (ws) => {
      const timer = setTimeout(() => ws.close(1008, 'hello timeout'), helloTimeoutMs);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => { clearTimeout(timer); authed.delete(ws); });
      ws.on('message', async (data, isBinary) => {
        const msg = isBinary ? null : parseClientMsg(data.toString());
        if (authed.has(ws)) {
          if (msg?.type !== 'cmd') return;
          try {
            const result = await Promise.race([
              dispatch(msg.cmd, msg.args),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('The laptop took too long to respond.')), 5000).unref()),
            ]);
            send(ws, { type: 'result', id: msg.id, ok: true, data: result });
          } catch (e) {
            send(ws, { type: 'result', id: msg.id, ok: false, error: (e as Error).message });
          }
          return;
        }
        if (msg?.type !== 'hello' || msg.token !== token) return ws.close(1008, 'unauthorized');
        clearTimeout(timer);
        authed.add(ws);
        send(ws, { type: 'ready' });
        hub.snapshot().forEach((m) => send(ws, m)); // late joiners get the current song at once
      });
    });
    wss.on('listening', () =>
      resolve({
        port: (wss.address() as { port: number }).port,
        close: () => new Promise<void>((r) => {
          clearInterval(tick); clearInterval(mediaTick);
          wss.clients.forEach((c) => c.terminate());
          wss.close(() => r());
        }),
      }),
    );
  });
}
