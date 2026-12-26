import { initiate } from './noise';
import v from './noise-vector.json';

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const out = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

describe('Noise, the phone’s side', () => {
  const start = () => initiate(hex(v.init_psks[0]), { prologue: hex(v.init_prologue), ephemeral: hex(v.init_ephemeral), payload: hex(v.messages[0].payload) });

  it('matches the published test vector', () => {
    const i = start();
    expect(out(i.message)).toBe(v.messages[0].ciphertext);
    const s = i.finish(hex(v.messages[1].ciphertext));
    expect(out(s.hash)).toBe(v.handshake_hash);
    v.messages.slice(2).forEach((m, n) => {
      if (n % 2 === 0) expect(out(s.seal(hex(m.payload)))).toBe(m.ciphertext);
      else expect(out(s.open(hex(m.ciphertext)))).toBe(m.payload);
    });
  });

  it('refuses a changed reply', () => {
    const reply = hex(v.messages[1].ciphertext);
    reply[reply.length - 1] ^= 1;
    expect(() => start().finish(reply)).toThrow();
    expect(() => start().finish(reply.subarray(0, 10))).toThrow();
  });
});
