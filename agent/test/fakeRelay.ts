// The real relay rules (relay/core.ts) on a local server, for the tests.
import { WebSocketServer } from 'ws';
import { createRoom, type Att, type Conn, type Usage } from '../../relay/core.ts';

export function startFakeRelay(usage: Usage = { day: '', messages: 0, bytes: 0 }) {
  const rooms = new Map<string, { room: ReturnType<typeof createRoom>; conns: Set<Conn> }>();
  const seen: Buffer[] = []; // every binary frame the relay ever handled
  const tokens: string[] = [];
  const wss = new WebSocketServer({ port: 0, handleProtocols: () => 'rabtix' });
  wss.on('connection', (ws, req) => {
    const name = req.url!.split('/').at(-1)!;
    let r = rooms.get(name);
    if (!r) {
      const conns = new Set<Conn>();
      rooms.set(name, r = { conns, room: createRoom({ conns: () => [...conns], usage }) });
    }
    let att: Att = { role: 'none' };
    const c: Conn = { att: () => att, save: (a) => { att = a; }, send: (d) => ws.send(d), close: (code, reason) => ws.close(code, reason) };
    r.conns.add(c);
    const token = (req.headers['sec-websocket-protocol'] ?? '').split(',')[1]?.trim() ?? '';
    tokens.push(token);
    const joined = r.room.join(c, name, token);
    ws.on('message', async (data: Buffer, isBinary) => { await joined; if (isBinary) seen.push(data); r.room.message(c, isBinary ? data : data.toString()); });
    ws.on('close', () => { r.conns.delete(c); r.room.gone(c); });
  });
  return new Promise<{ url: string; seen: Buffer[]; tokens: string[]; close(): Promise<void> }>((resolve) => wss.on('listening', () => resolve({
    url: `ws://127.0.0.1:${(wss.address() as { port: number }).port}`, seen, tokens,
    close: () => new Promise((done) => { wss.clients.forEach((x) => x.terminate()); wss.close(() => done()); }),
  })));
}
