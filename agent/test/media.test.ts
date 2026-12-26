import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import { parseLrc } from '../src/lrc.ts';
import { createLyricsFetcher } from '../src/lyrics.ts';
import { createMediaHub } from '../src/mediaHub.ts';
import type { NowPlaying, ServerMsg } from '../src/protocol.ts';

test('parseLrc: timestamps, multiple stamps per line, metadata and empty lines ignored, sorted', () => {
  const lines = parseLrc('[ar:Someone]\n[00:12.50]Hello\n[01:02.5][01:30.00]Again\n[00:20.00]\nnot a lyric line');
  assert.deepEqual(lines, [{ t: 12.5, text: 'Hello' }, { t: 62.5, text: 'Again' }, { t: 90, text: 'Again' }]);
});

const track: NowPlaying = { key: 'a|b|c', title: 'b', artist: 'a', album: 'c', playing: true, position: 3, duration: 200 };
const resp = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

test('lyrics: synced preferred; plain fallback is unsynced; 404 / network error / empty -> null', async () => {
  assert.deepEqual(await createLyricsFetcher(resp(200, { syncedLyrics: '[00:01.00]Hi', plainLyrics: 'Hi' }))(track), { synced: true, lines: [{ t: 1, text: 'Hi' }] });
  assert.deepEqual(await createLyricsFetcher(resp(200, { syncedLyrics: null, plainLyrics: 'One\n\nTwo' }))(track), { synced: false, lines: [{ t: 0, text: 'One' }, { t: 0, text: 'Two' }] });
  assert.equal(await createLyricsFetcher(resp(404, {}))(track), null);
  assert.equal(await createLyricsFetcher(async () => { throw new Error('offline'); })(track), null);
  assert.equal(await createLyricsFetcher(resp(200, { instrumental: true }))(track), null);
});

test('lyrics: same track is fetched only once', async () => {
  let n = 0;
  const f = createLyricsFetcher(async () => { n++; return new Response(JSON.stringify({ plainLyrics: 'x' })); });
  await f(track); await f({ ...track, position: 99 });
  assert.equal(n, 1);
});

const tick = () => new Promise((r) => setTimeout(r, 10));

test('hub: emits nowPlaying each poll; art+lyrics once per track; stale results dropped; snapshot', async () => {
  let cur: NowPlaying | null = track;
  let artCalls = 0, lyricCalls = 0;
  const out: ServerMsg[] = [];
  const hub = createMediaHub({
    source: { read: async () => cur, art: async () => { artCalls++; return 'data:x'; } },
    lyrics: async () => { lyricCalls++; return { synced: true, lines: [{ t: 1, text: 'Hi' }] }; },
    emit: (m) => out.push(m),
  });
  await hub.poll(); await tick(); await hub.poll(); await tick();
  assert.equal(out.filter((m) => m.type === 'nowPlaying').length, 2);
  assert.equal(artCalls, 1); assert.equal(lyricCalls, 1);
  assert.deepEqual(out.find((m) => m.type === 'art'), { type: 'art', key: 'a|b|c', data: 'data:x' });
  assert.deepEqual(hub.snapshot().map((m) => m.type), ['nowPlaying', 'art', 'lyrics']);

  cur = { ...track, key: 'z|y|x', title: 'y' };
  await hub.poll(); await tick();
  assert.equal(artCalls, 2);
  cur = null;
  await hub.poll();
  assert.deepEqual(hub.snapshot(), [{ type: 'nowPlaying', track: null }]);
});

test('hub: a failing source reads as nothing playing', async () => {
  const out: ServerMsg[] = [];
  const hub = createMediaHub({ source: { read: async () => { throw new Error('x'); }, art: async () => null }, lyrics: async () => null, emit: (m) => out.push(m) });
  await hub.poll();
  assert.deepEqual(out, [{ type: 'nowPlaying', track: null }]);
});

import WebSocket from 'ws';
import { startServer } from '../src/server.ts';

const join = (port: number) => new Promise<any[]>((resolve) => {
  const ws = new Phone(`ws://127.0.0.1:${port}`, 't'); const msgs: any[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: 't' })));
  setTimeout(() => { ws.close(); resolve(msgs); }, 350);
});

test('server: clients receive nowPlaying, art and lyrics; a late joiner gets them immediately', async () => {
  const s = await startServer({
    port: 0, keys: keys('t'), intervalMs: 50,
    media: { read: async () => track, art: async () => 'data:img' },
    lyrics: async () => ({ synced: true, lines: [{ t: 1, text: 'Hi' }] }),
  });
  try {
  const first = await join(s.port);
  assert.ok(first.some((m) => m.type === 'nowPlaying' && m.track?.title === 'b'));
  assert.ok(first.some((m) => m.type === 'art' && m.data === 'data:img'));
  assert.ok(first.some((m) => m.type === 'lyrics' && m.lines.length === 1));
  const late = await join(s.port); // song already known: art + lyrics arrive in the snapshot right after ready
  assert.deepEqual(late.slice(0, 4).map((m) => m.type), ['ready', 'nowPlaying', 'art', 'lyrics']);
  } finally { await s.close(); }
});


import { createFakeMedia } from '../src/fakeMedia.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';

test('fake player: shuffle toggles, repeat cycles off -> all -> one -> off, and the state is reported', async () => {
  const { source, control } = createFakeMedia();
  const st = async () => { const t = await source.read(); return [t?.shuffle, t?.repeat]; };
  assert.deepEqual(await st(), [false, 'off']);
  control('shuffle'); assert.deepEqual(await st(), [true, 'off']);
  control('repeat'); assert.deepEqual(await st(), [true, 'list']);
  control('repeat'); assert.deepEqual(await st(), [true, 'track']);
  control('repeat'); control('shuffle'); assert.deepEqual(await st(), [false, 'off']);
});

test('dispatcher routes media.shuffle and media.repeat to the player controls', async () => {
  const keys: string[] = [];
  const d = createDispatcher({ ...fakeControls(), media: async (k) => { keys.push(k); } });
  await d('media.shuffle'); await d('media.repeat');
  assert.deepEqual(keys, ['shuffle', 'repeat']);
});
