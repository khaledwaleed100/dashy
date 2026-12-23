import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOutbox } from '../src/outbox.ts';
import { XFER_MSG } from '../src/xfer.ts';

const dir = () => join(mkdtempSync(join(tmpdir(), 'dashy-out-')), 'outbox');
async function* body(...parts: string[]) { for (const p of parts) yield Buffer.from(p); }
const files = (d: string) => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).sort() : []);

test('dropped files are copied, offered under their own names, and deleted when closed', async () => {
  const d = dir(), o = createOutbox(d);
  const drop = await o.start([{ name: 'a b.txt', size: 5 }, { name: '..\\x', size: 0 }]);
  assert.match(drop, /^[0-9a-f]{24}$/);
  await assert.rejects(o.take(drop), /didn't arrive whole/);
  await o.write(drop, 0, body('he', 'llo'));
  await o.write(drop, 1, body());
  const s = await o.take(drop);
  assert.deepEqual(s.map((x) => [x.name, x.size]), [['a b.txt', 5], ['x', 0]]);
  assert.equal(Buffer.from(await s[0].read(1, 3)).toString(), 'ell');
  await assert.rejects(o.write(drop, 0, body('hello')), /isn't there/);
  for (const x of s) await x.close();
  assert.deepEqual(files(d), []);
});

test('shorter or longer than promised is refused and leaves nothing; numbers and lists are checked', async () => {
  const d = dir(), o = createOutbox(d);
  for (const bad of [null, [], [{ name: 'a', size: -1 }], [{ name: 'a', size: 1.5 }], [{ name: 7, size: 1 }], Array(101).fill({ name: 'a', size: 1 })]) {
    await assert.rejects(o.start(bad));
  }
  const drop = await o.start([{ name: 'a', size: 3 }]);
  await assert.rejects(o.write(drop, 0, body('ab')), /didn't arrive whole/);
  await assert.rejects(o.write(drop, 0, body('ab', 'cd')), /didn't arrive whole/);
  await assert.rejects(o.write(drop, 0, body('abc'), { length: 4 }), /didn't arrive whole/);
  for (const n of [1, -1, 0.5]) await assert.rejects(o.write(drop, n, body('abc')), /isn't there/);
  await assert.rejects(o.write('f'.repeat(24), 0, body('abc')), /isn't there/);
  assert.deepEqual(files(d), [drop]);
});

test('room is checked first, counting drops already on their way', async () => {
  const o = createOutbox(dir(), { free: async () => 268_435_456 + 100 });
  await assert.rejects(o.start([{ name: 'a', size: 101 }]), { message: XFER_MSG.room });
  await o.start([{ name: 'a', size: 60 }]);
  await assert.rejects(o.start([{ name: 'b', size: 60 }]), { message: XFER_MSG.room });
});

test('cancel, ten quiet minutes and a new start delete the copies', async () => {
  const d = dir();
  let t = 0;
  const o = createOutbox(d, { now: () => t });
  const a = await o.start([{ name: 'a', size: 3 }]);
  await o.write(a, 0, body('abc'));
  await o.cancel(a);
  await o.cancel('nope');
  assert.deepEqual(files(d), []);
  const b = await o.start([{ name: 'b', size: 3 }]);
  t = 599_000; await o.sweep(); assert.deepEqual(files(d), [b]);
  t = 601_000; await o.sweep(); assert.deepEqual(files(d), []);
  mkdirSync(join(d, 'old'), { recursive: true }); writeFileSync(join(d, 'old', '0'), 'x');
  await o.clear();
  assert.deepEqual(files(d), []);
});
