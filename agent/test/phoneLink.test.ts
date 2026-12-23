import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneLink } from '../src/phoneLink.ts';

const setup = () => {
  let t = 1000;
  const got: { c: unknown; m: any }[] = [];
  const p = createPhoneLink({ send: (c, m) => got.push({ c, m }), now: () => t });
  const to = (c: unknown) => got.filter((g) => g.c === c).map((g) => g.m);
  return { p, got, to, tick: (ms: number) => { t += ms; } };
};
const ALL = ['xfer', 'link', 'sent', 'ring'];

test('counts, and sends only to those that can', () => {
  const s = setup();
  s.p.join('old', { kind: 'app', can: [] });
  s.p.join('app', { kind: 'app', can: ['xfer', 'link', 'sent'] });
  s.p.join('watch', { kind: 'watch', can: ALL, device: 'd1' });
  assert.deepEqual(s.p.count('sent'), { able: 2, phones: 2, watchers: 1 });
  assert.deepEqual(s.p.count('ring'), { able: 1, phones: 2, watchers: 1 });
  const id = s.p.sendLink('https://Example.com');
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.deepEqual(s.to('app'), [{ type: 'sent', id, kind: 'link', url: 'https://example.com/' }]);
  assert.deepEqual(s.to('watch'), s.to('app'));
  assert.deepEqual(s.to('old'), []);
  s.p.announce({ type: 'offerEnd', offerId: 'x' });
  assert.equal(s.to('old').length, 0);
  assert.equal(s.to('watch').at(-1).type, 'offerEnd');
  s.p.leave('watch');
  assert.equal(s.p.count('ring').able, 0);
  assert.throws(() => s.p.sendLink('file:///x'), /That isn't a web link\./);
});

test('sent items: fetched by id, kept 10 minutes, at most 20, replayed once per device', () => {
  const s = setup();
  const text = s.p.sendText('secret words'), link = s.p.sendLink('https://a.com');
  assert.deepEqual(s.p.get(text), { kind: 'text', text: 'secret words' });
  assert.deepEqual(s.p.get(link), { kind: 'link', url: 'https://a.com/' });
  assert.throws(() => s.p.sendText('x'.repeat(100_001)));
  assert.throws(() => s.p.sendText(''));
  s.p.join('w1', { kind: 'watch', can: ALL, device: 'd1' });
  assert.deepEqual(s.to('w1'), [{ type: 'sent', id: text, kind: 'text' }, { type: 'sent', id: link, kind: 'link', url: 'https://a.com/' }]);
  s.p.leave('w1');
  s.p.join('w2', { kind: 'watch', can: ALL, device: 'd1' });
  assert.equal(s.to('w2').length, 0);
  // the app, opened from the notification, gets them too: every time it joins (the page drops what it already shows)
  s.p.join('a', { kind: 'app', can: ALL });
  assert.deepEqual(s.to('a'), s.to('w1'));
  s.p.join('a2', { kind: 'app', can: ALL });
  assert.deepEqual(s.to('a2'), s.to('w1'));
  s.p.join('old', { kind: 'app', can: [] });
  assert.equal(s.to('old').length, 0);
  s.tick(600_001);
  assert.throws(() => s.p.get(text), /That isn't there any more\./);
  const ids = Array.from({ length: 21 }, () => s.p.sendText('t'));
  assert.throws(() => s.p.get(ids[0]));
  s.p.get(ids[1]);
  assert.throws(() => s.p.get({} as any));
});

test('ring: watchers only, found, stop, ends by itself', () => {
  const s = setup();
  s.p.join('app', { kind: 'app', can: ALL });
  s.p.join('w', { kind: 'watch', can: ALL });
  assert.equal(s.p.ringState(), 'off');
  s.p.ring(true);
  const { id } = s.to('w')[0];
  assert.deepEqual(s.to('w')[0], { type: 'ring', id, seconds: 60 });
  assert.equal(s.to('app').length, 0);
  s.p.found('nope');
  assert.equal(s.p.ringState(), 'ringing');
  s.p.found(id);
  assert.equal(s.p.ringState(), 'found');
  s.tick(10_000);
  assert.equal(s.p.ringState(), 'off');
  s.p.ring(true); s.p.ring(false);
  assert.equal(s.to('w').at(-1).type, 'ringStop');
  s.p.ring(true); s.tick(60_000);
  assert.equal(s.p.ringState(), 'off');
});
