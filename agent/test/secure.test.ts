import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { CHUNK, createJoiner, helloFrame, parseHello, records } from '../src/secure.ts';

test('a message of any size comes back whole, in records Noise can carry', () => {
  const join = createJoiner(2_000_000);
  for (const size of [0, 1, CHUNK, CHUNK + 1, 1_000_000]) {
    const message = randomBytes(size), parts = records(message);
    assert.equal(parts.length, Math.max(1, Math.ceil(size / CHUNK)));
    assert.ok(parts.every((p) => p.length <= CHUNK + 1));
    const got = parts.map(join);
    assert.ok(got.slice(0, -1).every((x) => x === null));
    assert.deepEqual(got.at(-1), message);
  }
});

test('a message past the limit is refused, and so is an empty or unknown record', () => {
  const [first, second] = records(randomBytes(CHUNK + 10));
  const join = createJoiner(CHUNK + 5);
  assert.equal(join(first), null);
  assert.throws(() => join(second));
  assert.throws(() => createJoiner(10)(Buffer.alloc(0)));
  assert.throws(() => createJoiner(10)(Buffer.of(2, 1)));
});

test('the first frame says which key it was made with', () => {
  for (const id of ['pair', 'local', '0123456789ab']) assert.deepEqual(parseHello(helloFrame(id, Buffer.from('noise'))), { id, message: Buffer.from('noise') });
  const good = helloFrame('pair', randomBytes(48));
  assert.equal(parseHello(Buffer.alloc(0)), null);
  assert.equal(parseHello(good.subarray(0, 4)), null); // cut off inside the id
  assert.equal(parseHello(Buffer.concat([Buffer.of(1), good.subarray(1)])), null); // another version
  for (const id of ['', 'PAIR', 'abc', '0123456789AB', 'pair2']) assert.equal(parseHello(helloFrame(id, Buffer.from('x'))), null);
});
