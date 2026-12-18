import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../src/ytQueue.ts';
import { createYouTube } from '../src/youtube.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import type { Cdp } from '../src/cdp.ts';

const it = (id: string) => ({ id, title: `T ${id}`, channel: 'C', duration: '3:00', thumb: '' });

test('queue: append, play-next goes to the front, re-adding moves instead of duplicating, remove, clear, cap', () => {
  const q = createQueue(3);
  q.add(it('AAAAAAAAAAA')); q.add(it('BBBBBBBBBBB')); q.add(it('CCCCCCCCCCC'), true);
  assert.deepEqual(q.list().map((x) => x.id), ['CCCCCCCCCCC', 'AAAAAAAAAAA', 'BBBBBBBBBBB']);
  q.add(it('BBBBBBBBBBB'));                      // already queued: moved to the end, not doubled
  q.add(it('AAAAAAAAAAA'), true);
  assert.deepEqual(q.list().map((x) => x.id), ['AAAAAAAAAAA', 'CCCCCCCCCCC', 'BBBBBBBBBBB']);
  assert.equal(q.add(it('DDDDDDDDDDD')), false); // full: a new video is refused, nothing is dropped silently
  assert.deepEqual(q.list().map((x) => x.id), ['AAAAAAAAAAA', 'CCCCCCCCCCC', 'BBBBBBBBBBB']);
  assert.equal(q.add(it('BBBBBBBBBBB')), true);   // but moving one that is already queued is fine
  assert.equal(q.shift()?.id, 'AAAAAAAAAAA');
  q.remove('CCCCCCCCCCC'); assert.deepEqual(q.list().map((x) => x.id), ['BBBBBBBBBBB']);
  q.clear(); assert.deepEqual(q.list(), []);
  assert.equal(q.shift(), undefined);
});

const fakeCdp = (state: () => unknown): Cdp & { log: string[] } => {
  const log: string[] = [];
  return { log, evaluate: async (e: string) => { log.push('eval'); return (e.includes('video') ? state() : true) as any; }, navigate: async (u: string) => { log.push('nav ' + u); }, onClose() {}, close() {} };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('Next plays the first queued video and removes it; with an empty queue it uses YouTube\'s own Next button', async () => {
  const cdp = fakeCdp(() => null);
  const yt = createYouTube(async () => cdp, { watchMs: 1000 });
  await yt.queueAdd({ id: 'AAAAAAAAAAA', title: 'a', channel: 'c', duration: '1:00' });
  await yt.queueAdd({ id: 'BBBBBBBBBBB', title: 'b', channel: 'c', duration: '1:00' });
  await yt.next();
  assert.ok(cdp.log.includes('nav https://www.youtube.com/watch?v=AAAAAAAAAAA'));
  assert.deepEqual((await yt.queue()).map((x) => x.id), ['BBBBBBBBBBB']);
  await yt.next();
  assert.deepEqual(await yt.queue(), []);
  const before = cdp.log.length;
  await yt.next();                               // queue empty now: the page's own Next button
  assert.ok(cdp.log.slice(before).every((l) => l === 'eval'), 'no navigation, just a click script');
});

test('when the playing video is about to end, the next queued video starts - once', async () => {
  const state = { title: 'x', playing: true, ended: false, position: 99, duration: 100, volume: 1, muted: false, ad: false, url: 'https://www.youtube.com/watch?v=PLAYINGVID1', playlist: null };
  const cdp = fakeCdp(() => state);
  const yt = createYouTube(async () => cdp, { watchMs: 15 });
  await yt.queueAdd({ id: 'AAAAAAAAAAA', title: 'a', channel: 'c', duration: '1:00' });
  await yt.queueAdd({ id: 'BBBBBBBBBBB', title: 'b', channel: 'c', duration: '1:00' });
  await wait(120);
  const navs = cdp.log.filter((l) => l.startsWith('nav'));
  assert.deepEqual(navs, ['nav https://www.youtube.com/watch?v=AAAAAAAAAAA']);   // not twice, even though the state still looks "ending"
  assert.deepEqual((await yt.queue()).map((x) => x.id), ['BBBBBBBBBBB']);
});

test('no auto-advance in the middle of a video or during an ad', async () => {
  let s: any = { playing: true, ended: false, position: 10, duration: 100, ad: false, url: 'https://www.youtube.com/watch?v=PLAYINGVID1' };
  const cdp = fakeCdp(() => s);
  const yt = createYouTube(async () => cdp, { watchMs: 15 });
  await yt.queueAdd({ id: 'AAAAAAAAAAA', title: 'a', channel: 'c', duration: '1:00' });
  await wait(60);
  s = { ...s, position: 99, ad: true }; await wait(60);
  assert.equal(cdp.log.filter((l) => l.startsWith('nav')).length, 0);
});

test('a full queue says so', async () => {
  const yt = createYouTube(async () => fakeCdp(() => null), { watchMs: 1000 });
  for (let i = 0; i < 50; i++) await yt.queueAdd({ id: `V${String(i).padStart(10, '0')}`, title: 't', channel: 'c', duration: '1:00' });
  await assert.rejects(yt.queueAdd({ id: 'ZZZZZZZZZZZ', title: 't', channel: 'c', duration: '1:00' }), /full/);
  assert.equal((await yt.queue()).length, 50);
});

test('dispatcher: queue commands validate their input', async () => {
  const calls: any[] = [];
  const yt: any = { queue: async () => [], queueAdd: async (i: any, n: boolean) => calls.push(['add', i, n]), queueRemove: async (id: string) => calls.push(['rm', id]), queueClear: async () => calls.push(['clear']) };
  const d = createDispatcher(fakeControls(), { youtube: yt });
  await d('yt.queueAdd', { videoId: 'AAAAAAAAAAA', title: 'Hello', channel: 'Me', duration: '3:00', next: true });
  await d('yt.queueRemove', { videoId: 'AAAAAAAAAAA' }); await d('yt.queueClear'); await d('yt.queue');
  assert.deepEqual(calls, [['add', { id: 'AAAAAAAAAAA', title: 'Hello', channel: 'Me', duration: '3:00' }, true], ['rm', 'AAAAAAAAAAA'], ['clear']]);
  for (const bad of ['', 'short', 'has space!!', undefined as any]) await assert.rejects(d('yt.queueAdd', { videoId: bad, title: 't' }), /valid video/);
  await assert.rejects(d('yt.queueRemove', { videoId: 'x' }), /valid video/);
  await d('yt.queueAdd', { videoId: 'BBBBBBBBBBB', title: 'x'.repeat(500), channel: 5 as any, duration: {} as any });
  const last = calls[3][1] as { title: string; channel: string; duration: string };
  assert.equal(last.title.length, 200);          // over-long text is trimmed, wrong types become empty
  assert.deepEqual([last.channel, last.duration], ['', '']);
});
