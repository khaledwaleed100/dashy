import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOrCreateConfig, saveConfig } from '../src/config.ts';
import { createKeyring } from '../src/phones.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'keys-'));
const make = (d = dir()) => {
  const config = loadOrCreateConfig(d);
  return { d, config, keys: createKeyring(config, () => saveConfig(d, config)) };
};

test('settings from before encryption gain a pairing secret and a new token, which then stay', () => {
  const d = dir();
  writeFileSync(join(d, 'config.json'), JSON.stringify({ token: 'old', port: 8787 }));
  const a = loadOrCreateConfig(d);
  assert.notEqual(a.token, 'old');
  assert.match(a.pairSecret, /^[0-9a-f]{64}$/);
  assert.deepEqual(a.phones, []);
  const b = loadOrCreateConfig(d);
  assert.deepEqual([b.pairSecret, b.token], [a.pairSecret, a.token]);
});

test('a damaged list of phones costs the bad entries only', () => {
  const d = dir(), good = { id: '0123456789ab', key: 'a'.repeat(64), confirmed: true };
  writeFileSync(join(d, 'config.json'), JSON.stringify({ token: 't', port: 8787, pairSecret: 'short', phones: [good, null, { id: 'x' }, { ...good, key: 'zz' }] }));
  const c = loadOrCreateConfig(d);
  assert.deepEqual(c.phones, [good]);
  assert.match(c.pairSecret, /^[0-9a-f]{64}$/);
  writeFileSync(join(d, 'config.json'), JSON.stringify({ token: 't', port: 8787, phones: 'nonsense' }));
  assert.deepEqual(loadOrCreateConfig(d).phones, []);
});

test('the QR secret lasts until the new phone has signed in with its own key, then changes once', () => {
  const { d, config, keys } = make();
  const secret = config.pairSecret;
  assert.equal(keys.psk('pair')!.toString('hex'), secret);
  const phone = keys.enrol();
  assert.match(phone.id, /^[0-9a-f]{12}$/);
  assert.equal(keys.psk(phone.id)!.toString('hex'), phone.key);
  assert.equal(config.pairSecret, secret); // the connection could still drop before the phone saved its key
  keys.signedIn(phone.id);
  const next = config.pairSecret;
  assert.notEqual(next, secret);
  keys.signedIn(phone.id);
  keys.signedIn('pair');
  keys.signedIn('local');
  assert.equal(config.pairSecret, next);
  assert.equal(JSON.parse(readFileSync(join(d, 'config.json'), 'utf8')).pairSecret, next);
});

test('unknown ids have no key; the key for this computer comes from the token', () => {
  const { keys } = make();
  assert.equal(keys.psk('0123456789ab'), null);
  assert.equal(keys.psk('nonsense'), null);
  assert.equal(keys.psk('local')!.length, 32);
});

test('at most 8 phones: the one unused longest makes room, only when a new one has really joined', () => {
  const { config, keys } = make();
  const ids = Array.from({ length: 8 }, () => { const id = keys.enrol().id; assert.equal(keys.signedIn(id), true); return id; });
  assert.equal(keys.signedIn(ids[0]), false); // in use again, so no longer the oldest
  const extra = keys.enrol().id;
  assert.ok(ids.every((id) => keys.psk(id)), 'a phone that never finishes removes nobody');
  assert.ok(keys.psk(extra));
  assert.equal(keys.signedIn(extra), true);
  assert.equal(config.phones.length, 8);
  assert.equal(keys.psk(ids[1]), null);
  assert.ok(keys.psk(ids[0]) && keys.psk(extra));
});

test('keys handed out and never used do not pile up, and go when a phone joins', () => {
  const { config, keys } = make();
  const ids = Array.from({ length: 20 }, () => keys.enrol().id);
  assert.ok(config.phones.length <= 4);
  keys.signedIn(ids[19]);
  assert.deepEqual(config.phones.map((p) => p.id), [ids[19]]);
});

test('a new code forgets every phone; a failed save changes nothing', () => {
  const { config, keys } = make();
  const phone = keys.enrol(), before = { secret: config.pairSecret, token: config.token };
  const failing = createKeyring(config, () => { throw new Error('disk full'); });
  assert.throws(() => failing.reset());
  assert.throws(() => failing.enrol());
  assert.deepEqual([config.pairSecret, config.token, config.phones.length], [before.secret, before.token, 1]);
  keys.reset();
  assert.equal(keys.psk(phone.id), null);
  assert.notEqual(config.pairSecret, before.secret);
  assert.notEqual(config.token, before.token);
});
