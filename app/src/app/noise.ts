// The encryption to the laptop: Noise_NNpsk0_25519_AESGCM_SHA256, the phone's side. The laptop's is agent/src/noise.ts and
// the Android services' is Noise.java; all three are checked against the same published test vector.
// Plain JavaScript (noble), so it works the same in every WebView and keeps messages in order.
import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

export type Session = { seal(plain: Uint8Array): Uint8Array; open(data: Uint8Array): Uint8Array; hash: Uint8Array };
export type NoiseOpts = { prologue?: Uint8Array; payload?: Uint8Array; ephemeral?: Uint8Array }; // ephemeral: for tests only

const NAME = new TextEncoder().encode('Noise_NNpsk0_25519_AESGCM_SHA256'); // 32 bytes, so it is the first hash as it stands
const EMPTY = new Uint8Array(0);

export function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function hkdf(ck: Uint8Array, input: Uint8Array): [Uint8Array, Uint8Array, Uint8Array] {
  const temp = hmac(sha256, ck, input), a = hmac(sha256, temp, Uint8Array.of(1)), b = hmac(sha256, temp, join(a, Uint8Array.of(2)));
  return [a, b, hmac(sha256, temp, join(b, Uint8Array.of(3)))];
}

// One direction: a key and the count of what it has sealed. A record opens only in its turn.
function cipher(key: Uint8Array) {
  let n = 0;
  const nonce = () => { const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(n)); return iv; };
  return {
    seal(plain: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array { const out = gcm(key, nonce(), ad).encrypt(plain); n++; return out; },
    open(data: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array { const out = gcm(key, nonce(), ad).decrypt(data); n++; return out; }, // throws if it was changed
  };
}

/** The phone speaks first: send `message`, then give `finish` what comes back. */
export function initiate(psk: Uint8Array, o: NoiseOpts = {}): { message: Uint8Array; finish(reply: Uint8Array): Session } {
  if (psk.length !== 32) throw new Error('bad key');
  let ck: Uint8Array = NAME, h: Uint8Array = sha256(join(NAME, o.prologue ?? EMPTY)), c: ReturnType<typeof cipher>;
  const mixHash = (d: Uint8Array) => { h = sha256(join(h, d)); };
  const mixKey = (input: Uint8Array) => { const [a, b] = hkdf(ck, input); ck = a; c = cipher(b); };
  const [a, t, k] = hkdf(ck, psk); ck = a; mixHash(t); c = cipher(k); // "psk"
  const secret = o.ephemeral ?? x25519.utils.randomSecretKey(), mine = x25519.getPublicKey(secret);
  mixHash(mine); mixKey(mine); // "e": with a pre-shared key the public key goes into the keys too
  const sealed = c!.seal(o.payload ?? EMPTY, h);
  mixHash(sealed);
  return {
    message: join(mine, sealed),
    finish(reply) {
      if (reply.length < 48) throw new Error('too short');
      const their = reply.subarray(0, 32);
      mixHash(their); mixKey(their);
      mixKey(x25519.getSharedSecret(secret, their)); // "ee"; throws for a low-order key
      c.open(reply.subarray(32), h);
      mixHash(reply.subarray(32));
      const [k1, k2] = hkdf(ck, EMPTY), out = cipher(k1), inn = cipher(k2);
      return { seal: (p) => out.seal(p), open: (d) => inn.open(d), hash: h };
    },
  };
}
