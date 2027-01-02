// A socket that does the handshake and encrypts, with the same face as the WebSocket the rest of the app uses:
// strings in and out, and `onopen` once it is safe to talk. How records travel: see agent/src/secure.ts.
// Away from home the same link runs through the relay, which forwards it and can open none of it.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { initiate, join, type Session } from './noise';
import type { Pairing } from './protocol';

const CHUNK = 65_518; // 65535 minus the 16-byte tag and the flag
const MAX_MESSAGE = 16_500_000; // a clipboard picture or a screen capture

export function fromHex(s: string): Uint8Array {
  return Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

// What lets this phone into the laptop's room: made from its own key (agent/src/away/tokens.ts does the same).
const relayToken = (key: string) => toHex(hmac(sha256, fromHex(key), new TextEncoder().encode('rabtix away guest')));

export function secureSocket(p: Pairing, make: (url: string, protocols?: string[]) => WebSocket = (u, s) => new WebSocket(u, s), away = false): WebSocket {
  const raw = away && p.away ? make(`${p.away.url}/away/${p.away.room}`, ['rabtix', relayToken(p.key)]) : make(p.url);
  raw.binaryType = 'arraybuffer';
  const text = new TextEncoder(), id = text.encode(p.id);
  let session: Session | null = null;
  let hand: ReturnType<typeof initiate> | null = null;
  let parts: Uint8Array[] = [], size = 0;

  const face = {
    onopen: null as ((e: Event) => void) | null,
    onmessage: null as ((e: MessageEvent) => void) | null,
    onclose: null as ((e: CloseEvent) => void) | null,
    onerror: null as ((e: Event) => void) | null,
    get readyState() { return raw.readyState === 1 && !session ? 0 : raw.readyState; }, // still "connecting" until the handshake is done
    get bufferedAmount() { return raw.bufferedAmount; },
    send(message: string) {
      if (!session) throw new Error('Not connected yet.');
      const bytes = text.encode(message);
      let at = 0;
      do {
        const part = bytes.subarray(at, at + CHUNK);
        at += CHUNK;
        raw.send(session.seal(join(Uint8Array.of(at < bytes.length ? 1 : 0), part)) as BufferSource);
      } while (at < bytes.length);
    },
    close(code?: number, reason?: string) { raw.close(code, reason); },
  };

  raw.onopen = () => {
    hand = initiate(fromHex(p.key), { prologue: text.encode(away ? `dashy/2|away|${p.id}` : `dashy/2|${p.id}`) });
    raw.send(join(Uint8Array.of(2, id.length), id, hand.message) as BufferSource);
  };
  raw.onmessage = (e) => {
    if (away && typeof e.data === 'string') return bye(e.data); // the relay's own words; everything from the laptop is binary
    try {
      const data = new Uint8Array(e.data as ArrayBuffer);
      if (!session) {
        session = hand!.finish(data);
        face.onopen?.(new Event('open'));
        return;
      }
      const record = session.open(data);
      size += record.length - 1;
      if (size > MAX_MESSAGE) throw new Error('message too large');
      parts.push(record.subarray(1));
      if (record[0] === 1) return;
      const whole = join(...parts);
      parts = []; size = 0;
      face.onmessage?.({ data: new TextDecoder().decode(whole) } as MessageEvent);
    } catch {
      raw.close(); // not from the laptop, or damaged: start again
    }
  };
  // Said before the close, which can take seconds to arrive.
  const bye = (said: string) => {
    let code: unknown;
    try { code = JSON.parse(said)?.code; } catch { return; }
    if (typeof code !== 'number') return;
    raw.onclose = null;
    raw.close();
    face.onclose?.({ code, reason: 'away' } as CloseEvent);
  };
  raw.onclose = (e) => face.onclose?.(e);
  raw.onerror = (e) => face.onerror?.(e);
  return face as unknown as WebSocket;
}
