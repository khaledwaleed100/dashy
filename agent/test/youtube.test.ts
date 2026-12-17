import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { WebSocketServer } from 'ws';
import { connectCdp, type Cdp } from '../src/cdp.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { createYouTube } from '../src/youtube.ts';
import { parseYoutubeUrl, searchJs, STATE_JS } from '../src/youtubeScripts.ts';

test('parseYoutubeUrl: only https YouTube hosts; youtu.be is normalised; everything else is null', () => {
  assert.equal(parseYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseYoutubeUrl(' https://youtu.be/dQw4w9WgXcQ '), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseYoutubeUrl('https://music.youtube.com/watch?v=abc'), 'https://music.youtube.com/watch?v=abc');
  for (const bad of ['http://www.youtube.com/watch?v=x', 'https://evil.com/youtube.com', 'https://youtube.com.evil.com/', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', 'https://youtu.be/short']) {
    assert.equal(parseYoutubeUrl(bad), null, bad);
  }
});

const run = (js: string, doc: any, win: any, loc: any) => new Function('document', 'window', 'location', `return ${js}`)(doc, win, loc);

test('STATE_JS reads title, position, volume from the video element; null when there is none', () => {
  const { document, window } = parseHTML('<html><head><title>My song - YouTube</title></head><body><video></video></body></html>');
  const v: any = document.querySelector('video');
  Object.assign(v, { paused: false, ended: false, currentTime: 12.5, duration: 200, volume: 0.42, muted: false });
  const s = run(STATE_JS, document, window, { href: 'https://www.youtube.com/watch?v=x' });
  assert.deepEqual(s, { title: 'My song', playing: true, position: 12.5, duration: 200, volume: 42, muted: false, ad: false, url: 'https://www.youtube.com/watch?v=x' });
  const empty = parseHTML('<html><body></body></html>');
  assert.equal(run(STATE_JS, empty.document, empty.window, { href: 'https://www.youtube.com/watch?v=x' }), null);
  // the home page and search results play muted preview videos: that is not "playing on your laptop"
  assert.equal(run(STATE_JS, document, window, { href: 'https://www.youtube.com/' }), null);
  assert.equal(run(STATE_JS, document, window, { href: 'https://www.youtube.com/results?search_query=x' }), null);
  assert.ok(run(STATE_JS, document, window, { href: 'https://www.youtube.com/shorts/abcdefghijk' }), 'shorts count');
});

const initialData = { contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [
  { itemSectionRenderer: { contents: [
    { videoRenderer: { videoId: 'AAAAAAAAAAA', title: { runs: [{ text: 'First ' }, { text: 'video' }] }, ownerText: { runs: [{ text: 'Chan' }] }, lengthText: { simpleText: '3:45' } } },
    { adSlotRenderer: {} },
    { videoRenderer: { videoId: 'BBBBBBBBBBB', title: { runs: [{ text: 'Second' }] } } },
  ] } },
] } } } } };

test('searchJs: extracts videos, skips non-videos, null until this query\'s page has loaded', () => {
  const { document } = parseHTML('<html></html>');
  const ok = run(searchJs('lofi beats'), document, { ytInitialData: initialData }, { href: 'https://www.youtube.com/results?search_query=lofi+beats' });
  assert.deepEqual(ok, [{ id: 'AAAAAAAAAAA', title: 'First video', channel: 'Chan', duration: '3:45' }, { id: 'BBBBBBBBBBB', title: 'Second', channel: '', duration: '' }]);
  // old page still showing (different query) or data not there yet -> null (caller keeps waiting)
  assert.equal(run(searchJs('lofi beats'), document, { ytInitialData: initialData }, { href: 'https://www.youtube.com/results?search_query=other' }), null);
  assert.equal(run(searchJs('lofi beats'), document, {}, { href: 'https://www.youtube.com/results?search_query=lofi+beats' }), null);
});

test('connectCdp: evaluate returns values, surfaces page exceptions, times out, reports close', async () => {
  const wss = new WebSocketServer({ port: 0 });
  wss.on('connection', (ws) => ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    const e = m.params?.expression;
    if (e === 'hang') return;
    ws.send(JSON.stringify(e === 'boom'
      ? { id: m.id, result: { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: x' } } } }
      : { id: m.id, result: { result: { value: e === 'q' ? { a: 1 } : 42 } } }));
  }));
  await new Promise((r) => wss.once('listening', r));
  const cdp = await connectCdp(`ws://127.0.0.1:${(wss.address() as any).port}`, { timeoutMs: 150 });
  assert.deepEqual(await cdp.evaluate('q'), { a: 1 });
  assert.equal(await cdp.evaluate('1+1'), 42);
  await assert.rejects(cdp.evaluate('boom'), /ReferenceError/);
  await assert.rejects(cdp.evaluate('hang'), /too long/);
  const closed = new Promise<void>((r) => cdp.onClose(r));
  wss.clients.forEach((c) => c.terminate());
  await closed;
  wss.close();
});

const fakeCdp = (answers: (expr: string) => unknown): Cdp & { log: string[] } => {
  const log: string[] = [];
  return { log, evaluate: async (e: string) => { log.push(e); return answers(e) as any; }, navigate: async (u: string) => { log.push('nav ' + u); }, onClose() {}, close() {} };
};

test('createYouTube: search navigates, waits for this query\'s results, adds thumbnails', async () => {
  let polls = 0;
  const cdp = fakeCdp((e) => (e.includes('ytInitialData') ? (++polls < 3 ? null : [{ id: 'AAAAAAAAAAA', title: 't', channel: 'c', duration: '1:00' }]) : null));
  const yt = createYouTube(async () => cdp, { pollMs: 5 });
  const r = await yt.search('lofi beats');
  assert.equal(cdp.log[0], 'nav https://www.youtube.com/results?search_query=lofi%20beats');
  assert.deepEqual(r, [{ id: 'AAAAAAAAAAA', title: 't', channel: 'c', duration: '1:00', thumb: 'https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg' }]);
});

test('createYouTube: no video -> friendly errors; seek builds the right script', async () => {
  const none = createYouTube(async () => fakeCdp(() => false));
  await assert.rejects(none.playPause(), /Nothing is playing/);
  await assert.rejects(none.next(), /no next video/);
  const cdp = fakeCdp(() => true);
  const yt = createYouTube(async () => cdp);
  await yt.seek({ delta: -10 }); await yt.seek({ to: 42 });
  assert.match(cdp.log[0], /currentTime \+ -10|currentTime \+ \(-10\)/);
  assert.match(cdp.log[1], /currentTime = .*42/);
});

test('createYouTube: a dropped Chrome connection is re-established once', async () => {
  let connects = 0;
  const bad: Cdp = { evaluate: async () => { throw new Error('CDP_CLOSED'); }, navigate: async () => { throw new Error('CDP_CLOSED'); }, onClose() {}, close() {} };
  const good = fakeCdp(() => ({ title: 'x' }));
  const yt = createYouTube(async () => (++connects === 1 ? bad : good));
  assert.deepEqual(await yt.state(), { title: 'x' });
  assert.equal(connects, 2);
});

test('dispatcher: yt commands validate input and need a YouTube backend', async () => {
  const calls: string[] = [];
  const yt: any = { open: async (u: string) => calls.push('open ' + u), search: async (q: string) => (calls.push('search ' + q), []), state: async () => null,
    playPause: async () => {}, seek: async (a: any) => calls.push('seek ' + JSON.stringify(a)), volume: async (l: number) => calls.push('vol ' + l), fullscreen: async () => {}, next: async () => {}, prev: async () => {} };
  const d = createDispatcher(fakeControls(), { youtube: yt });
  await d('yt.search', { query: '  lofi  ' });
  await d('yt.open', { url: 'https://youtu.be/dQw4w9WgXcQ' });
  await d('yt.seek', { delta: 10 }); await d('yt.volume', { level: 30 });
  assert.deepEqual(calls, ['search lofi', 'open https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'seek {"delta":10}', 'vol 30']);
  await assert.rejects(d('yt.search', { query: '   ' }), /Type something/);
  await assert.rejects(d('yt.search', { query: 'x'.repeat(201) }), /too long/);
  await assert.rejects(d('yt.open', { url: 'https://evil.com' }), /YouTube link/);
  await assert.rejects(d('yt.seek', {}), /seek/i);
  await assert.rejects(d('yt.seek', { delta: NaN }), /seek/i);
  await assert.rejects(d('yt.volume', { level: 101 }), /0 and 100/);
  await assert.rejects(createDispatcher(fakeControls())('yt.state'), /not available/);
});

import { ACCOUNT_JS, SIGNIN_URL } from '../src/youtubeScripts.ts';

test('ACCOUNT_JS: reads the page\'s logged-in flag; anything else counts as signed out', () => {
  const { document } = parseHTML('<html></html>');
  assert.equal(run(ACCOUNT_JS, document, { yt: { config_: { LOGGED_IN: true } } }, {}), true);
  assert.equal(run(ACCOUNT_JS, document, { yt: { config_: { LOGGED_IN: false } } }, {}), false);
  assert.equal(run(ACCOUNT_JS, document, {}, {}), false);
});

test('sign in: opens Google\'s sign-in page and returns to YouTube; account() reports the state', async () => {
  assert.match(SIGNIN_URL, /^https:\/\/accounts\.google\.com\/.*service=youtube/);
  assert.match(decodeURIComponent(SIGNIN_URL), /continue=https:\/\/www\.youtube\.com\//);
  const cdp = fakeCdp(() => true);
  const yt = createYouTube(async () => cdp);
  await yt.signIn();
  assert.equal(cdp.log[0], `nav ${SIGNIN_URL}`);
  assert.deepEqual(await yt.account(), { signedIn: true });
  assert.deepEqual(await createYouTube(async () => fakeCdp(() => undefined)).account(), { signedIn: false });
});

test('dispatcher: yt.signin and yt.account are routed', async () => {
  const calls: string[] = [];
  const yt: any = { signIn: async () => { calls.push('signin'); }, account: async () => ({ signedIn: false }) };
  const d = createDispatcher(fakeControls(), { youtube: yt });
  await d('yt.signin');
  assert.deepEqual(await d('yt.account'), { signedIn: false });
  assert.deepEqual(calls, ['signin']);
});

test('state() and account() never launch Chrome; if it is not running they say nothing is playing / signed out', async () => {
  const launches: boolean[] = [];
  const yt = createYouTube(async (launch) => { launches.push(launch); throw new Error('NOT_RUNNING'); });
  assert.equal(await yt.state(), null);
  assert.deepEqual(await yt.account(), { signedIn: false });
  assert.deepEqual(launches, [false, false]);
  await assert.rejects(yt.playPause(), /NOT_RUNNING|Chrome/); // real commands do launch (launch=true)
  assert.equal(launches[2], true);
});
