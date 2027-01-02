// The Cloudflare side of the relay: /away/<room> goes to that laptop's room, everything else is the website.
import { DurableObject } from 'cloudflare:workers';
import { createRoom, type Att, type Conn, type Usage } from './core.ts';

type Env = { ROOM: DurableObjectNamespace<Room>; ASSETS: Fetcher };

const AWAY = /^\/away\/([0-9a-f]{64})$/;
const ASKS = /^rabtix, ?[0-9a-f]{64}$/;
const SAVE_EVERY = 500; // messages between writes of the day's count

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const match = AWAY.exec(new URL(request.url).pathname);
    if (!match) return env.ASSETS.fetch(request);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 });
    // nothing of ours asks without a token: don't wake a room for anything else
    if (!ASKS.test(request.headers.get('Sec-WebSocket-Protocol') ?? '')) return new Response('Not found', { status: 404 });
    return env.ROOM.get(env.ROOM.idFromName(match[1])).fetch(request);
  },
};

export class Room extends DurableObject<Env> {
  private usage: Usage = { day: '', messages: 0, bytes: 0 };
  private saved = 0;
  private wrapped = new WeakMap<WebSocket, Conn>();
  private room = createRoom({ conns: () => this.ctx.getWebSockets().map((ws) => this.conn(ws)), usage: this.usage });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered while asleep
    ctx.blockConcurrencyWhile(async () => {
      Object.assign(this.usage, await ctx.storage.get<Usage>('usage'));
      this.saved = this.usage.messages;
    });
  }

  private conn(ws: WebSocket): Conn {
    let c = this.wrapped.get(ws);
    if (!c) this.wrapped.set(ws, c = {
      att: () => (ws.deserializeAttachment() as Att | null) ?? { role: 'none' },
      save: (a) => ws.serializeAttachment(a),
      send: (d) => { try { ws.send(d); } catch { /* going away */ } },
      close: (code, reason) => { try { ws.close(code, reason); } catch { /* already closed */ } },
    });
    return c;
  }

  override async fetch(request: Request): Promise<Response> {
    const name = AWAY.exec(new URL(request.url).pathname)![1];
    // The token travels as a second subprotocol name: never in the address, so never in a log.
    const [kind, token = ''] = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim());
    if (kind !== 'rabtix') return new Response('Not found', { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    await this.room.join(this.conn(server), name, token);
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'rabtix' } });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    this.room.message(this.conn(ws), typeof message === 'string' ? message : new Uint8Array(message));
    if (Math.abs(this.usage.messages - this.saved) >= SAVE_EVERY) this.keep();
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    this.room.gone(this.conn(ws));
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ }
    this.keep();
  }

  override webSocketError(ws: WebSocket): void {
    this.room.gone(this.conn(ws));
  }

  private keep(): void {
    // only a room that carried something writes: a stranger trying room names leaves nothing behind
    if (this.usage.messages === this.saved) return;
    this.saved = this.usage.messages;
    void this.ctx.storage.put('usage', { ...this.usage });
  }
}
