import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initiate, respond } from '../src/noise.ts';

const v = JSON.parse(readFileSync(new URL('noise-vector.json', import.meta.url), 'utf8'));
const hex = (s: string) => Buffer.from(s, 'hex');
const psk = hex(v.init_psks[0]), prologue = hex(v.init_prologue);
const [m1, m2, ...rest] = v.messages.map((m: { payload: string; ciphertext: string }) => ({ plain: hex(m.payload), wire: hex(m.ciphertext) }));

function pair() {
  const i = initiate(psk, { prologue, ephemeral: hex(v.init_ephemeral), payload: m1.plain });
  const r = respond(psk, i.message, { prologue, ephemeral: hex(v.resp_ephemeral), payload: m2.plain });
  return { i, r, phone: i.finish(r.message) };
}

test('the published test vector, byte for byte', () => {
  const { i, r, phone } = pair();
  assert.deepEqual(i.message, m1.wire);
  assert.deepEqual(r.message, m2.wire);
  assert.equal(phone.hash.toString('hex'), v.handshake_hash);
  assert.equal(r.session.hash.toString('hex'), v.handshake_hash);
  rest.forEach((m: { plain: Buffer; wire: Buffer }, n: number) => {
    const [from, to] = n % 2 === 0 ? [phone, r.session] : [r.session, phone]; // the phone speaks first
    assert.deepEqual(from.seal(m.plain), m.wire);
    assert.deepEqual(to.open(m.wire), m.plain);
  });
});

test('a wrong key, a wrong prologue or a changed byte is refused', () => {
  const i = initiate(psk, { prologue });
  assert.throws(() => respond(Buffer.alloc(32, 1), i.message, { prologue }));
  assert.throws(() => respond(psk, i.message, { prologue: Buffer.from('other') }));
  const bad = Buffer.from(i.message); bad[bad.length - 1] ^= 1;
  assert.throws(() => respond(psk, bad, { prologue }));
  assert.throws(() => respond(psk, i.message.subarray(0, 20), { prologue }));
  const r = respond(psk, i.message, { prologue });
  const reply = Buffer.from(r.message); reply[0] ^= 1;
  assert.throws(() => i.finish(reply));
});

test('a record can be neither replayed, reordered nor sent back to its sender', () => {
  const i = initiate(psk), r = respond(psk, i.message), phone = i.finish(r.message);
  const a = phone.seal(Buffer.from('a')), b = phone.seal(Buffer.from('b'));
  assert.throws(() => r.session.open(b));
  assert.throws(() => phone.open(a));
  assert.equal(r.session.open(a).toString(), 'a'); // a refused record does not use up its turn
  assert.throws(() => r.session.open(a));
  assert.equal(r.session.open(b).toString(), 'b');
});

test('every connection gets new keys', () => {
  const run = () => { const i = initiate(psk), r = respond(psk, i.message); return i.finish(r.message).seal(Buffer.from('same')); };
  assert.notDeepEqual(run(), run());
});
