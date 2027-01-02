// A phone for the tests: a `ws` socket that does the handshake and encrypts, so tests read and write plain messages.
// `token` stands for the laptop: by default it signs in as a phone that already has its own key there.
import { createHash } from 'node:crypto';
import { WebSocket, type ClientOptions } from 'ws';
import { createKeyring, type Keyring } from '../src/phones.ts';
import type { Config } from '../src/config.ts';
import { initiate, type Session } from '../src/noise.ts';
import { createJoiner, helloFrame, prologue, records } from '../src/secure.ts';

export const PHONE = 'feedfacecafe';
export const phoneKey = (token: string) => createHash('sha256').update(`test phone ${token}`).digest();
export const settings = (token: string): Config => ({ token, port: 0, pairSecret: '1'.repeat(64), phones: [{ id: PHONE, key: phoneKey(token).toString('hex'), confirmed: true }] });
export const keys = (token: string, config = settings(token), save: () => void = () => {}): Keyring => createKeyring(config, save);

export class Phone extends WebSocket {
  #session: Session | null = null;
  #handshake: ReturnType<typeof initiate> | null = null;
  #join = createJoiner(1e9);
  readonly #id: string;
  readonly #psk: Buffer;
  readonly #away: boolean;

  // relay: the token this phone shows the relay. Then the handshake is the away one.
  constructor(url: string, token: string, { id = PHONE, psk, relay, away = relay !== undefined, ...options }: ClientOptions & { id?: string; psk?: Buffer; relay?: string; away?: boolean } = {}) {
    super(url, relay === undefined ? [] : ['rabtix', relay], options);
    this.#id = id;
    this.#away = away;
    this.#psk = psk ?? keys(token).psk(id)!;
  }

  override emit(event: string | symbol, ...args: any[]): boolean {
    if (event === 'open') {
      this.#handshake = initiate(this.#psk, { prologue: prologue(this.#id, this.#away) });
      super.send(helloFrame(this.#id, this.#handshake.message));
      return true;
    }
    if (event !== 'message') return super.emit(event, ...args);
    if (args[1] === false) return super.emit('bye', JSON.parse(args[0].toString()).code); // the relay's own words
    if (!this.#session) {
      this.#session = this.#handshake!.finish(args[0]);
      return super.emit('open');
    }
    const whole = this.#join(this.#session.open(args[0]));
    return whole ? super.emit('message', whole, false) : true;
  }

  override send(data: any, cb?: any): void {
    if (!this.#session) return void cb?.(); // turned away at the handshake
    const parts = records(Buffer.from(data));
    parts.forEach((part, n) => super.send(this.#session!.seal(part), n === parts.length - 1 ? cb : undefined));
  }
}
