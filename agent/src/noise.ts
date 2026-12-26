// The encryption between phone and laptop: Noise_NNpsk0_25519_AESGCM_SHA256 (noiseprotocol.org, revision 34).
// Both sides hold the same 32-byte key and make a new key pair for every connection. The app has its own copy of this
// (app/src/app/noise.ts, and Noise.java); all three are checked against the same published test vector.
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, randomBytes, type KeyObject } from 'node:crypto';

export type Session = { seal(plain: Uint8Array): Buffer; open(data: Uint8Array): Buffer; hash: Buffer };
export type NoiseOpts = { prologue?: Uint8Array; payload?: Uint8Array; ephemeral?: Buffer }; // ephemeral: for tests only

const NAME = Buffer.from('Noise_NNpsk0_25519_AESGCM_SHA256'); // 32 bytes, so it is the first hash as it stands
const TAG = 16, EMPTY = Buffer.alloc(0);

const sha = (...parts: Uint8Array[]) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const hmac = (key: Uint8Array, ...parts: Uint8Array[]) => { const h = createHmac('sha256', key); for (const p of parts) h.update(p); return h.digest(); };

function hkdf(ck: Buffer, input: Uint8Array): [Buffer, Buffer, Buffer] {
  const temp = hmac(ck, input), a = hmac(temp, Buffer.of(1)), b = hmac(temp, a, Buffer.of(2));
  return [a, b, hmac(temp, b, Buffer.of(3))];
}

// One direction: a key and the count of what it has sealed. A record opens only in its turn.
function cipher(key: Buffer) {
  let n = 0n;
  const nonce = () => { const iv = Buffer.alloc(12); iv.writeBigUInt64BE(n, 4); return iv; };
  return {
    seal(plain: Uint8Array, ad: Uint8Array = EMPTY): Buffer {
      const c = createCipheriv('aes-256-gcm', key, nonce());
      c.setAAD(ad);
      const out = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
      n++;
      return out;
    },
    open(data: Uint8Array, ad: Uint8Array = EMPTY): Buffer {
      if (data.length < TAG) throw new Error('too short');
      const d = createDecipheriv('aes-256-gcm', key, nonce(), { authTagLength: TAG });
      d.setAAD(ad);
      d.setAuthTag(data.subarray(data.length - TAG));
      const out = Buffer.concat([d.update(data.subarray(0, data.length - TAG)), d.final()]); // throws if it was changed
      n++;
      return out;
    },
  };
}

// Raw X25519 keys wrapped in the DER that Node reads.
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex'), SPKI = Buffer.from('302a300506032b656e032100', 'hex');
function keyPair(secret: Buffer = randomBytes(32)): { key: KeyObject; public: Buffer } {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8, secret]), format: 'der', type: 'pkcs8' });
  return { key, public: createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(SPKI.length) };
}
const dh = (key: KeyObject, their: Uint8Array) => // Node throws for a low-order key
  diffieHellman({ privateKey: key, publicKey: createPublicKey({ key: Buffer.concat([SPKI, their]), format: 'der', type: 'spki' }) });

function symmetric(psk: Uint8Array, prologue: Uint8Array) {
  if (psk.length !== 32) throw new Error('bad key');
  let ck: Buffer = NAME, h: Buffer = sha(NAME, prologue), c: ReturnType<typeof cipher>;
  const mixHash = (d: Uint8Array) => { h = sha(h, d); };
  const mixKey = (input: Uint8Array) => { const [a, b] = hkdf(ck, input); ck = a; c = cipher(b); };
  // "psk" token
  const [a, t, k] = hkdf(ck, psk); ck = a; mixHash(t); c = cipher(k);
  return {
    // "e" token; with a pre-shared key the public key is mixed into the keys too
    e(pub: Uint8Array) { mixHash(pub); mixKey(pub); },
    ee(shared: Buffer) { mixKey(shared); },
    seal(plain: Uint8Array) { const out = c.seal(plain, h); mixHash(out); return out; },
    open(data: Uint8Array) { const out = c.open(data, h); mixHash(data); return out; },
    split(initiator: boolean): Session {
      const [k1, k2] = hkdf(ck, EMPTY);
      const [out, inn] = initiator ? [cipher(k1), cipher(k2)] : [cipher(k2), cipher(k1)];
      return { seal: (p) => out.seal(p), open: (d) => inn.open(d), hash: h };
    },
  };
}

// The phone's side.
export function initiate(psk: Uint8Array, o: NoiseOpts = {}): { message: Buffer; finish(reply: Uint8Array): Session } {
  const s = symmetric(psk, o.prologue ?? EMPTY), mine = keyPair(o.ephemeral);
  s.e(mine.public);
  const message = Buffer.concat([mine.public, s.seal(o.payload ?? EMPTY)]);
  return {
    message,
    finish(reply) {
      const their = reply.subarray(0, 32);
      s.e(their);
      s.ee(dh(mine.key, their));
      s.open(reply.subarray(32));
      return s.split(true);
    },
  };
}

// The laptop's side. Throws unless the message was made with the same key.
export function respond(psk: Uint8Array, message: Uint8Array, o: NoiseOpts = {}): { message: Buffer; session: Session } {
  const s = symmetric(psk, o.prologue ?? EMPTY), their = message.subarray(0, 32);
  if (their.length !== 32) throw new Error('too short');
  s.e(their);
  s.open(message.subarray(32));
  const mine = keyPair(o.ephemeral);
  s.e(mine.public);
  s.ee(dh(mine.key, their));
  const reply = Buffer.concat([mine.public, s.seal(o.payload ?? EMPTY)]);
  return { message: reply, session: s.split(false) };
}
