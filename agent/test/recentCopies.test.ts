import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRecentCopies, type CopySource, type Peek } from '../src/recentCopies.ts';

const tick = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let seq = 1, cur: Peek = { kind: 'text', text: 'already there' }, peeks = 0, broken = false, clock = 0;
  const source: CopySource = {
    seq: async () => seq,
    peek: async () => { peeks++; if (broken) throw new Error('busy'); return cur; },
    put: async (c) => { if (broken) throw new Error('0x800401D0'); cur = c; seq++; },
  };
  const copies = createRecentCopies({ source, now: () => ++clock });
  const poll = async () => { t.mock.timers.tick(1000); await tick(); };
  const copy = async (p: Peek) => { cur = p; seq++; await poll(); };
  return { copies, copy, poll, held: () => cur, pass: (ms: number) => { clock += ms; }, peeks: () => peeks, broke: (b: boolean) => { broken = b; }, on: async () => { copies.set(true); await tick(); } };
}
const text = (s: string): Peek => ({ kind: 'text', text: s });
const image = (bytes: number, fill: number): Peek => ({ kind: 'image', png: Buffer.alloc(bytes, fill), preview: `data:image/jpeg;base64,${fill}` });
const texts = (c: { list(): any[] }) => c.list().map((x) => x.text);

test('recent copies: off by default; what was there when turned on is not taken', async (t) => {
  const h = harness(t);
  assert.equal(h.copies.on(), false);
  await h.copy(text('before'));
  assert.equal(h.peeks(), 0);
  await h.on();
  await h.poll();
  assert.deepEqual(h.copies.list(), []);
  await h.copy(text('a'));
  assert.deepEqual(texts(h.copies), ['a']);
});

test('recent copies: private and unsupported never listed; the same again moves to the top; remove, clear, off', async (t) => {
  const h = harness(t);
  await h.on();
  await h.copy(text('a'));
  await h.copy({ kind: 'none' });
  await h.copy(text('b'));
  const a = h.copies.list()[1];
  await h.copy(text('a'));
  assert.deepEqual(texts(h.copies), ['a', 'b']);
  assert.equal(h.copies.list()[0].id, a.id);
  await h.copy(image(3, 1));
  await h.copy(text('c'));
  await h.copy(image(3, 1));
  assert.deepEqual(h.copies.list().map((x) => x.kind), ['image', 'text', 'text', 'text']);
  assert.equal(h.copies.get(a.id)?.kind, 'text');
  h.copies.remove(a.id);
  assert.equal(h.copies.get(a.id), null);
  h.copies.clear();
  assert.deepEqual(h.copies.list(), []);
  await h.copy(text('d'));
  h.copies.set(false);
  assert.equal(h.copies.on(), false);
  assert.deepEqual(h.copies.list(), []);
});

test('recent copies: 20 items and 40 MB together', async (t) => {
  const h = harness(t);
  await h.on();
  for (let i = 0; i < 25; i++) await h.copy(text(`t${i}`));
  assert.equal(h.copies.list().length, 20);
  assert.equal(texts(h.copies)[0], 't24');
  for (let i = 0; i < 9; i++) await h.copy(image(6 * 1024 * 1024, i));
  const bytes = h.copies.list().reduce((n, c) => n + (c.kind === 'image' ? c.png.length : Buffer.byteLength(c.text)), 0);
  assert.ok(bytes <= 40 * 1024 * 1024);
  assert.equal(h.copies.list()[0].kind, 'image');
});

test('recent copies: a failed look is tried 3 times then skipped, and nothing is logged', async (t) => {
  const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => t.mock.method(console, m));
  const h = harness(t);
  await h.on();
  h.broke(true);
  await h.copy(text('secret'));
  for (let i = 0; i < 5; i++) await h.poll();
  assert.equal(h.peeks(), 3);
  h.broke(false);
  await h.copy(text('next'));
  assert.deepEqual(texts(h.copies), ['next']);
  for (const s of spies) assert.equal(s.mock.callCount(), 0);
});

test('recent copies: an answer that arrives after turning off is dropped', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let seq = 1, answer!: (p: Peek) => void;
  const copies = createRecentCopies({ source: { seq: async () => seq, peek: () => new Promise((r) => { answer = r; }), put: async () => {} } });
  copies.set(true); await tick();
  seq++; t.mock.timers.tick(1000); await tick();
  copies.set(false); copies.set(true);
  answer(text('late')); await tick();
  assert.deepEqual(copies.list(), []);
  copies.set(false);
});

test('recent copies: nothing is written to disk', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/recentCopies.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /node:fs|writeFile|console\./);
});

test('recent copies: copy puts the whole thing back and the list stays; a busy clipboard and a gone item say so', async (t) => {
  const h = harness(t);
  await h.on();
  await h.copy(text('a'));
  await h.copy(image(9, 1));
  await h.copy(text('b'));
  const before = h.copies.list(), n = h.peeks();
  await h.copies.copy(before[1].id);
  assert.equal((h.held() as { png: Buffer }).png.length, 9);
  await h.poll();
  assert.deepEqual(h.copies.list(), before);
  assert.equal(h.peeks(), n, 'its own copy is not read back');
  await h.copy(text('c'));
  assert.deepEqual(texts(h.copies), ['c', 'b', undefined, 'a']);
  h.broke(true);
  await assert.rejects(h.copies.copy(before[0].id), { message: "Couldn't copy that. Try again." });
  await assert.rejects(h.copies.copy('nope'), { message: "That copy isn't there any more." });
});

test('recent copies: one screenshot put on the clipboard twice is listed once; a later one that only looks the same is its own', async (t) => {
  const h = harness(t);
  await h.on();
  const nearly = { ...image(3, 1), png: Buffer.from([1, 1, 2]) } as Peek;
  await h.copy(image(3, 1));
  await h.copy(nearly);
  assert.equal(h.copies.list().length, 1);
  assert.deepEqual((h.copies.list()[0] as { png: Buffer }).png, Buffer.from([1, 1, 2]), 'the newer one is kept');
  h.pass(20_000);
  await h.copy(image(3, 1));
  assert.equal(h.copies.list().length, 2);
});
