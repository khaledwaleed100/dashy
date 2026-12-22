import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput, fakeInputSink, type InputSink } from '../src/input.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { KEYS, type Cmd } from '../src/protocol.ts';

const NOKEY = 'Which key?', BADKEY = "That key isn't allowed.", BADMODS = 'Which modifier keys?', EMPTY = 'Type something first.', LONG = "That's too much to type at once.", BADBTN = 'Which button?', BUSY = "The laptop can't keep up with typing — wait a moment.", NOSINK = "Remote input isn't available on this laptop.";
const msg = (e: Error) => e.message;
const rejects = (p: Promise<unknown>, m: string) => assert.rejects(p, (e: Error) => msg(e) === m);

test('fast move: integers, clamped to +-1000, junk ignored', () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  h.fast({ type: 'in', k: 'move', dx: 99999, dy: -99999 });
  h.fast({ type: 'in', k: 'move', dx: 3.7, dy: -2.2 });
  for (const bad of [NaN, Infinity, -Infinity, '5', null, {}, [], true, undefined]) {
    h.fast({ type: 'in', k: 'move', dx: bad, dy: 1 });
    h.fast({ type: 'in', k: 'move', dx: 1, dy: bad });
  }
  assert.deepEqual(sink.log, [['move', 1000, -1000], ['move', 4, -2]]);
});

test('fast scroll clamps to +-50', () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  h.fast({ type: 'in', k: 'scroll', dx: 500, dy: -500 });
  h.fast({ type: 'in', k: 'scroll', dx: 7, dy: -8 });
  assert.deepEqual(sink.log, [['scroll', 50, -50], ['scroll', 7, -8]]);
});

test('fast btn: only left/right with a boolean down', () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  h.fast({ type: 'in', k: 'btn', b: 'left', down: true });
  h.fast({ type: 'in', k: 'btn', b: 'right', down: false });
  h.fast({ type: 'in', k: 'btn', b: 'middle', down: true });
  h.fast({ type: 'in', k: 'btn', b: 'left', down: 1 });
  h.fast({ type: 'in', k: 'btn', b: 'left' });
  h.fast({ type: 'in', k: 'btn', down: true });
  assert.deepEqual(sink.log, [['button', 'left', true], ['button', 'right', false]]);
});

test('fast ignores garbage without throwing', () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  for (const m of [null, undefined, 5, 'move', [], [1, 2], {}, { type: 'in' }, { type: 'in', k: 'zoom', dx: 1, dy: 1 }, { type: 'out', k: 'move', dx: 1, dy: 1 }, { k: 'move', dx: 1, dy: 1 }]) assert.doesNotThrow(() => h.fast(m));
  assert.deepEqual(sink.log, []);
});

test('flood cap: 300 per second, resets next second', () => {
  let t = 5000; const sink = fakeInputSink(), h = createInput({ sink, now: () => t });
  for (let i = 0; i < 400; i++) h.fast({ type: 'in', k: 'move', dx: 1, dy: 1 });
  assert.equal(sink.log.length, 300);
  t += 1000;
  for (let i = 0; i < 400; i++) h.fast({ type: 'in', k: 'move', dx: 1, dy: 1 });
  assert.equal(sink.log.length, 600);
});

test('flood cap is per socket', () => {
  const sink = fakeInputSink(), h = createInput({ sink, now: () => 1000 });
  const a = {}, b = {};
  for (let i = 0; i < 400; i++) { h.fast({ type: 'in', k: 'move', dx: 1, dy: 1 }, a); h.fast({ type: 'in', k: 'move', dx: 1, dy: 1 }, b); }
  assert.equal(sink.log.length, 600);
});

test('key reaches the sink; bad keys and mods get their message', async () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  await h.key({ key: 'a', mods: ['ctrl'] });
  await h.key({ key: 'F12' });
  assert.deepEqual(sink.log, [['key', 'a', ['ctrl']], ['key', 'F12', []]]);
  await rejects(h.key({ key: 'Power' }), BADKEY);
  await rejects(h.key({ key: 'A' }), BADKEY);
  for (const k of [undefined, 5, null, {}, [], '']) await rejects(h.key({ key: k }), NOKEY);
  for (const m of [['ctrl', 'ctrl'], ['meta'], 'ctrl', {}, [1], null]) await rejects(h.key({ key: 'a', mods: m }), BADMODS);
  assert.equal(sink.log.length, 2);
});

test('text: validation and whole delivery', async () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  for (const t of ['', undefined, 5, null, {}]) await rejects(h.text(t), EMPTY);
  await rejects(h.text('x'.repeat(501)), LONG);
  await h.text('x'.repeat(500));
  await h.text('مرحبا 👋\nhi');
  assert.deepEqual(sink.log, [['text', 'x'.repeat(500)], ['text', 'مرحبا 👋\nhi']]);
});

test('click: down then up, double repeats; bad button', async () => {
  const sink = fakeInputSink(), h = createInput({ sink });
  await h.click({ b: 'left' });
  assert.deepEqual(sink.log, [['button', 'left', true], ['button', 'left', false]]);
  sink.log.length = 0;
  await h.click({ b: 'right', double: true });
  assert.deepEqual(sink.log, [['button', 'right', true], ['button', 'right', false], ['button', 'right', true], ['button', 'right', false]]);
  for (const b of [undefined, 'middle', 1, null]) await rejects(h.click({ b }), BADBTN);
});

test('ordering: 50 mixed calls reach the sink in call order', async () => {
  const inner = fakeInputSink(); const log: string[] = [];
  const slow = (tag: string, i: number) => new Promise<void>((r) => setTimeout(() => { log.push(tag); r(); }, (50 - i) % 4));
  let i = 0;
  const sink: InputSink = { ...inner, key: async (k) => slow('k' + k, i++), text: async (s) => slow('t' + s, i++), button: (b, d) => { log.push(`b${b}${d}`); } };
  const h = createInput({ sink }); const exp: string[] = []; const ps: Promise<void>[] = [];
  for (let n = 0; n < 50; n++) {
    if (n % 3 === 0) { ps.push(h.key({ key: 'a' })); exp.push('ka'); }
    else if (n % 3 === 1) { ps.push(h.text('s' + n)); exp.push('ts' + n); }
    else { ps.push(h.click({ b: 'left' })); exp.push('bleft' + true, 'bleft' + false); }
  }
  await Promise.all(ps);
  assert.deepEqual(log, exp);
});

test('queue cap rejects the overflow, keeps the rest', async () => {
  const inner = fakeInputSink(); const rel: (() => void)[] = [];
  const sink: InputSink = { ...inner, key: () => new Promise<void>((r) => rel.push(r)) };
  const h = createInput({ sink, queueMax: 3 });
  const ps = [h.key({ key: 'a' }), h.key({ key: 'b' }), h.key({ key: 'c' })];
  await rejects(h.key({ key: 'd' }), BUSY);
  await rejects(h.text('hi'), BUSY);
  rel.shift()!(); await ps[0];
  const again = h.key({ key: 'e' }); // a slot freed
  while (rel.length) { rel.shift()!(); await new Promise((r) => setImmediate(r)); }
  await Promise.all([...ps, again]);
});

test('a rejecting sink does not block later calls', async () => {
  const inner = fakeInputSink(); let n = 0;
  const sink: InputSink = { ...inner, key: async (k, m) => { if (n++ === 0) throw new Error('boom'); return inner.key(k, m); } };
  const h = createInput({ sink });
  const p1 = h.key({ key: 'a' }), p2 = h.key({ key: 'b' });
  await rejects(p1, 'boom'); await p2;
  assert.deepEqual(inner.log, [['key', 'b', []]]);
});

test('release works while a key is pending', async () => {
  const inner = fakeInputSink(); let calls = 0;
  const sink: InputSink = { ...inner, key: () => new Promise<void>(() => {}), releaseAll: async () => { calls++; } };
  const h = createInput({ sink });
  void h.key({ key: 'a' });
  await h.release();
  assert.equal(calls, 1);
});

// ---- dispatcher ----
test('dispatcher: four input commands', async () => {
  const sink = fakeInputSink(), d = createDispatcher(fakeControls(), { input: createInput({ sink }) });
  await d('input.key', { key: 'Right' });
  await d('input.key', { key: 'a', mods: ['ctrl', 'shift'] });
  await d('input.text', { text: 'hi' });
  await d('input.click', { b: 'left', double: true });
  await d('input.release');
  assert.deepEqual(sink.log.map((e) => (e as unknown[])[0]), ['key', 'key', 'text', 'button', 'button', 'button', 'button', 'releaseAll']);
});

test('dispatcher: bad arguments get the hub messages', async () => {
  const d = createDispatcher(fakeControls(), { input: createInput({ sink: fakeInputSink() }) });
  await rejects(d('input.key', {}), NOKEY);
  await rejects(d('input.key'), NOKEY);
  await rejects(d('input.key', { key: 'x1' }), BADKEY);
  await rejects(d('input.key', { key: 'a', mods: ['a'] }), BADMODS);
  await rejects(d('input.text', {}), EMPTY);
  await rejects(d('input.text', { text: 'x'.repeat(501) }), LONG);
  await rejects(d('input.click', {}), BADBTN);
});

test('dispatcher: missing hub', async () => {
  const d = createDispatcher(fakeControls());
  for (const c of ['input.key', 'input.text', 'input.click', 'input.release'] as Cmd[]) await rejects(d(c, { key: 'a', text: 'a', b: 'left' }), NOSINK);
});

test('dispatcher: click and release have no cooldown', async () => {
  const sink = fakeInputSink(), d = createDispatcher(fakeControls(), { input: createInput({ sink }), now: () => 0 });
  for (let i = 0; i < 3; i++) { await d('input.click', { b: 'left', double: true }); await d('input.release'); }
  assert.equal(sink.log.length, 3 * 4 + 3);
});

// ---- fuzz ----
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('fuzz: hostile values never crash and the sink only sees clean input', async () => {
  const r = rng(12345), pick = <T,>(a: T[]): T => a[Math.floor(r() * a.length)];
  const prims = (): unknown => pick<() => unknown>([
    () => Math.floor((r() - 0.5) * 1e9), () => (r() - 0.5) * 3000, () => NaN, () => Infinity, () => -Infinity, () => 1e308, () => -0,
    () => 'x'.repeat(Math.floor(r() * 700)), () => '', () => pick(['a', 'Enter', 'F5', 'Right', 'left', 'right', 'ctrl', 'win', '__proto__', 'constructor']),
    () => null, () => undefined, () => true, () => false, () => [], () => ['ctrl'], () => ['ctrl', 'ctrl'], () => ['ctrl', 'alt', 'shift', 'win'], () => ({}), () => ({ a: { b: [1, { c: 2 }] } }),
    () => [[], [[]]], () => '👋'.repeat(Math.floor(r() * 400)), () => Symbol.iterator.toString(), () => 12.5, () => -7,
  ])();
  const sink = fakeInputSink(); let t = 0;
  const hub = createInput({ sink, now: () => t++ * 5, queueMax: 50 });
  const d = createDispatcher(fakeControls(), { input: hub, now: () => 0 });
  const cmds: Cmd[] = ['input.key', 'input.text', 'input.click', 'input.release'];
  for (let i = 0; i < 6000; i++) {
    const kind = r();
    if (kind < 0.5) {
      const m: Record<string, unknown> = { type: pick<unknown>(['in', 'in', 'in', 'x', prims()]) };
      for (const f of ['k', 'dx', 'dy', 'b', 'down']) if (r() < 0.85) m[f] = f === 'k' ? pick<unknown>(['move', 'scroll', 'btn', prims()]) : prims();
      assert.doesNotThrow(() => hub.fast(r() < 0.1 ? prims() : m, pick([{}, {}, undefined])));
    } else {
      const args: Record<string, unknown> = {};
      for (const f of ['key', 'mods', 'text', 'b', 'double']) if (r() < 0.7) args[f] = prims();
      await d(pick(cmds), r() < 0.05 ? (prims() as never) : (args as never)).catch((e) => assert.ok(e instanceof Error));
    }
  }
  const keys = new Set<string>(KEYS), mods = new Set(['ctrl', 'alt', 'shift', 'win']);
  assert.ok(sink.log.length > 100);
  for (const e of sink.log as unknown[][]) {
    if (e[0] === 'move' || e[0] === 'scroll') {
      const lim = e[0] === 'move' ? 1000 : 50;
      for (const v of [e[1], e[2]] as number[]) assert.ok(Number.isInteger(v) && Math.abs(v) <= lim, `${e}`);
    } else if (e[0] === 'button') assert.ok((e[1] === 'left' || e[1] === 'right') && typeof e[2] === 'boolean');
    else if (e[0] === 'key') { assert.ok(keys.has(e[1] as string)); assert.ok(Array.isArray(e[2]) && (e[2] as string[]).every((m) => mods.has(m)) && new Set(e[2] as string[]).size === (e[2] as string[]).length); }
    else if (e[0] === 'text') assert.ok(typeof e[1] === 'string' && e[1].length >= 1 && e[1].length <= 500);
    else assert.equal(e[0], 'releaseAll');
  }
});
