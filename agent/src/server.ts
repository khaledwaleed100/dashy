import { WebSocketServer, WebSocket } from 'ws';
import { fakeStats } from './fakeStats.ts';
import { parseClientMsg, type ServerMsg, type Stats } from './protocol.ts';

export type ServerOpts = { port: number; token: string; intervalMs?: number; helloTimeoutMs?: number; getStats?: () => Promise<Stats> | Stats };

export function startServer(o: ServerOpts): Promise<{ port: number; close(): Promise<void> }> {
  const { token, intervalMs = 1000, helloTimeoutMs = 3000, getStats = fakeStats } = o;
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: o.port, maxPayload: 4096 });
    const authed = new Set<WebSocket>();
    const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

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

    wss.on('error', (e: NodeJS.ErrnoException) => { clearInterval(tick); reject(e.code === 'EADDRINUSE' ? new Error('PORT_IN_USE') : e); });
    wss.on('connection', (ws) => {
      const timer = setTimeout(() => ws.close(1008, 'hello timeout'), helloTimeoutMs);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => { clearTimeout(timer); authed.delete(ws); });
      ws.on('message', (data, isBinary) => {
        if (authed.has(ws)) return; // no commands until Phase 2
        const msg = isBinary ? null : parseClientMsg(data.toString());
        if (!msg || msg.token !== token) return ws.close(1008, 'unauthorized');
        clearTimeout(timer);
        authed.add(ws);
        send(ws, { type: 'ready' });
      });
    });
    wss.on('listening', () =>
      resolve({
        port: (wss.address() as { port: number }).port,
        close: () => new Promise<void>((r) => {
          clearInterval(tick);
          wss.clients.forEach((c) => c.terminate());
          wss.close(() => r());
        }),
      }),
    );
  });
}
