import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createWindows, windowCommand } from '../src/ui/window.ts';

const URL_ = 'http://127.0.0.1:8788/#k=abc';

test('window command: Edge first, else Chrome or Brave, as an app window with its own profile', () => {
  const b = (id: any) => ({ id, name: id, exe: `${id}.exe` });
  const c = windowCommand([b('chrome'), b('edge')], URL_, '/a')!;
  assert.equal(c.exe, 'edge.exe');
  assert.deepEqual(c.args, [`--app=${URL_}`, `--user-data-dir=${resolve('/a', 'window-profile')}`, '--window-size=1000,700', '--no-first-run']);
  assert.equal(windowCommand([b('opera'), b('brave')], URL_, '/a')!.exe, 'brave.exe');
  assert.equal(windowCommand([b('opera')], URL_, '/a'), null);
});

function harness() {
  const opened: (string | undefined)[] = [], timers: { fn: () => void; ms: number; off?: boolean }[] = [];
  let gone = 0, t = 10_000;
  const w = createWindows({
    open: (page) => opened.push(page), onGone: () => gone++, now: () => t,
    setTimer: (fn, ms) => { const x = { fn, ms }; timers.push(x); return x; }, clearTimer: (h) => { if (h) (h as { off: boolean }).off = true; },
  });
  const fire = () => { for (const x of timers.splice(0)) if (!x.off) x.fn(); };
  return { w, opened, fire, gone: () => gone, pass: (ms: number) => { t += ms; } };
}
const tick = () => new Promise((r) => setImmediate(r));

test('one window: the old one is told to close before a new one opens', async () => {
  const h = harness();
  await h.w.show();
  assert.equal(h.opened.length, 1);
  assert.equal(h.w.seen('a'), false);
  h.pass(5000);
  const again = h.w.show('phones');
  await tick();
  assert.equal(h.opened.length, 1, 'waits for the old one');
  assert.equal(h.w.seen('a'), true);
  h.w.bye('a');
  await again;
  assert.deepEqual(h.opened, [undefined, 'phones']);
  h.fire();
  assert.equal(h.gone(), 0, 'replaced, not gone');
  assert.equal(h.w.seen('b'), false);
});

test('an old window that does not answer does not stop the new one; two quick asks open one', async () => {
  const h = harness();
  h.w.seen('a');
  const one = h.w.show(), two = h.w.show();
  await tick();
  h.fire(); // the wait runs out
  await Promise.all([one, two]);
  await h.w.show();
  assert.equal(h.opened.length, 1);
});

test('window gone: said only when it stays gone (a reload comes straight back)', () => {
  const h = harness();
  h.w.seen('a'); h.w.bye('a'); h.w.seen('b'); h.fire();
  assert.equal(h.gone(), 0);
  h.w.bye('b'); h.fire();
  assert.equal(h.gone(), 1);
  h.w.bye('nobody'); h.fire();
  assert.equal(h.gone(), 1);
});

test('leaving: every window is told to close', async () => {
  const h = harness();
  h.w.seen('a');
  const done = h.w.leave();
  assert.equal(h.w.seen('a'), true);
  assert.equal(h.w.seen('new'), true);
  h.w.bye('a'); h.w.bye('new');
  await done;
  await h.w.show();
  assert.equal(h.opened.length, 0);
  h.fire();
  assert.equal(h.gone(), 0);
});
