// How encrypted messages travel. The phone's first frame names the key it used and carries the first handshake message.
// After the handshake, each message is one or more records (Noise allows 65535 bytes each), a flag byte first:
// 1 = more follows, 0 = the last one. The app and the Android code do the same.
export const CHUNK = 65_518; // 65535 minus the 16-byte tag and the flag
const VERSION = 2;
const ID = /^(pair|local|[0-9a-f]{12})$/;

// Away has its own, so a handshake made for one road can't be moved to the other to gain what home allows.
export const prologue = (id: string, away = false): Buffer => Buffer.from(away ? `dashy/2|away|${id}` : `dashy/2|${id}`);

export const helloFrame = (id: string, message: Uint8Array): Buffer =>
  Buffer.concat([Buffer.of(VERSION, id.length), Buffer.from(id, 'ascii'), message]);

export function parseHello(frame: Buffer): { id: string; message: Buffer } | null {
  if (frame.length < 2 || frame[0] !== VERSION || frame.length < 2 + frame[1]) return null;
  const id = frame.toString('latin1', 2, 2 + frame[1]);
  return ID.test(id) ? { id, message: frame.subarray(2 + frame[1]) } : null;
}

export function records(message: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let at = 0;
  do {
    const part = message.subarray(at, at + CHUNK);
    at += CHUNK;
    out.push(Buffer.concat([Buffer.of(at < message.length ? 1 : 0), part]));
  } while (at < message.length);
  return out;
}

// One per connection: what is half-received goes when the connection does.
export function createJoiner(max: number | (() => number)): (record: Buffer) => Buffer | null {
  let parts: Buffer[] = [], size = 0;
  return (record) => {
    const flag = record[0];
    if (flag !== 0 && flag !== 1) throw new Error('bad record');
    size += record.length - 1;
    if (size > (typeof max === 'number' ? max : max())) throw new Error('message too large');
    parts.push(record.subarray(1));
    if (flag === 1) return null;
    const whole = Buffer.concat(parts);
    parts = []; size = 0;
    return whole;
  };
}
