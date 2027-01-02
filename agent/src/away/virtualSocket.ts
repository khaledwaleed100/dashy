// One phone behind the relay, with the face of a `ws` socket, so server.ts treats it like any other connection.
import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';

export class RelayedSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  readonly bufferedAmount = 0; // its life is shown by what it says (liveness.ts), not by bytes moving
  private readonly n: number;
  private readonly host: WebSocket;

  constructor(host: WebSocket, n: number) {
    super();
    this.host = host;
    this.n = n;
  }

  send(data: Uint8Array, cb?: (e?: Error) => void): void {
    if (this.readyState !== WebSocket.OPEN) return cb?.(new Error('closed'));
    this.host.send(Buffer.concat([Buffer.of(this.n), data]), cb);
  }

  ping(): void { /* a ping can't pass the relay: the phone sends its own */ }

  close(code = 1000): void {
    if (this.readyState !== WebSocket.OPEN) return;
    if (this.host.readyState === WebSocket.OPEN) this.host.send(JSON.stringify({ t: 'close', n: this.n, code }));
    this.ended(code);
  }

  terminate(): void { this.close(); }

  /** The other side is gone. 'close' comes later, as a real socket's does. */
  ended(code = 1000): void {
    if (this.readyState !== WebSocket.OPEN) return;
    this.readyState = WebSocket.CLOSED;
    setImmediate(() => this.emit('close', code, Buffer.alloc(0)));
  }
}
