import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { WebSocketServer } from 'ws';
import { connectCdp, type Cdp } from '../src/cdp.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { createYouTube } from '../src/youtube.ts';
import { jumpJs, parseYoutubeUrl, searchJs, STATE_JS } from '../src/youtubeScripts.ts';

test('parseYoutubeUrl: only https YouTube hosts; youtu.be is normalised; everything else is null', () => {
  assert.equal(parseYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseYoutubeUrl(' https://youtu.be/dQw4w9WgXcQ '), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseYoutubeUrl('https://music.youtube.com/watch?v=abc'), 'https://music.youtube.com/watch?v=abc');
  assert.equal(parseYoutubeUrl('https://www.youtube.com/playlist?list=PLabcdefghij123'), 'https://www.youtube.com/watch?list=PLabcdefghij123');
  assert.equal(parseYoutubeUrl('https://www.youtube.com/playlist'), null);
  assert.equal(parseYoutubeUrl('https://www.youtube.com/playlist?list=a b<script>'), null);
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
  assert.deepEqual(s, { title: 'My song', playing: true, ended: false, position: 12.5, duration: 200, volume: 42, muted: false, ad: false, url: 'https://www.youtube.com/watch?v=x', playlist: null });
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
    { playlistRenderer: { playlistId: 'PLxxxxxxxxxxxx', title: { simpleText: 'Study mix' }, videoCount: '24', shortBylineText: { runs: [{ text: 'DJ Calm' }] }, thumbnails: [{ thumbnails: [{ url: 'https://i.ytimg.com/vi/ZZZ/small.jpg' }, { url: 'https://i.ytimg.com/vi/ZZZ/big.jpg' }] }] } },
  ] } },
] } } } } };

test('searchJs: extracts videos, skips non-videos, null until this query\'s page has loaded', () => {
  const { document } = parseHTML('<html></html>');
  const ok = run(searchJs('lofi beats'), document, { ytInitialData: initialData }, { href: 'https://www.youtube.com/results?search_query=lofi+beats' });
  assert.deepEqual(ok, [
    { kind: 'video', id: 'AAAAAAAAAAA', title: 'First video', channel: 'Chan', duration: '3:45' },
    { kind: 'video', id: 'BBBBBBBBBBB', title: 'Second', channel: '', duration: '' },
    { kind: 'playlist', id: 'PLxxxxxxxxxxxx', title: 'Study mix', channel: 'DJ Calm', duration: '24 videos', thumb: 'https://i.ytimg.com/vi/ZZZ/big.jpg' },
  ]);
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
  const cdp = fakeCdp((e) => (e.includes('ytInitialData') ? (++polls < 3 ? null : [{ kind: 'video', id: 'AAAAAAAAAAA', title: 't', channel: 'c', duration: '1:00' }, { kind: 'playlist', id: 'PLxxxxxxxxxxxx', title: 'p', channel: 'c', duration: '3 videos', thumb: 'https://i.ytimg.com/vi/P/x.jpg' }]) : null));
  const yt = createYouTube(async () => cdp, { pollMs: 5 });
  const r = await yt.search('lofi beats');
  assert.equal(cdp.log[0], 'nav https://www.youtube.com/results?search_query=lofi%20beats');
  assert.deepEqual(r, [
    { kind: 'video', id: 'AAAAAAAAAAA', title: 't', channel: 'c', duration: '1:00', thumb: 'https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg' },
    { kind: 'playlist', id: 'PLxxxxxxxxxxxx', title: 'p', channel: 'c', duration: '3 videos', thumb: 'https://i.ytimg.com/vi/P/x.jpg' },
  ]);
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

test('ACCOUNT_JS: signed-in flag plus avatar; name null when not on the page', () => {
  const { document } = parseHTML('<html><body><button id="avatar-btn"><img src="https://yt3.ggpht.com/a.jpg"></button></body></html>');
  const on = { yt: { config_: { LOGGED_IN: true } } };
  assert.deepEqual(run(ACCOUNT_JS, document, on, {}), { signedIn: true, avatar: 'https://yt3.ggpht.com/a.jpg', name: null, onYt: true });
  assert.deepEqual(run(ACCOUNT_JS, document, { yt: { config_: { LOGGED_IN: false } } }, {}), { signedIn: false, avatar: null, name: null, onYt: true });
  assert.deepEqual(run(ACCOUNT_JS, document, {}, {}), { signedIn: false, avatar: null, name: null, onYt: false });
  const bare = parseHTML('<html><body></body></html>').document;
  assert.deepEqual(run(ACCOUNT_JS, bare, on, {}), { signedIn: true, avatar: null, name: null, onYt: true });
  const http = parseHTML('<html><body><button id="avatar-btn"><img src="http://x/a.jpg"></button></body></html>').document;
  assert.equal(run(ACCOUNT_JS, http, on, {}).avatar, null);
});

test('sign in: opens Google\'s sign-in page and returns to YouTube; account() reports the state', async () => {
  assert.match(SIGNIN_URL, /^https:\/\/accounts\.google\.com\/.*service=youtube/);
  assert.match(decodeURIComponent(SIGNIN_URL), /continue=https:\/\/www\.youtube\.com\//);
  const me = { signedIn: true, avatar: null, name: null };
  const cdp = fakeCdp(() => me);
  const yt = createYouTube(async () => cdp, { signInPollMs: 1000 });
  await yt.signIn();
  assert.ok(cdp.log.includes(`nav ${SIGNIN_URL}`)); // after the baseline read
  assert.deepEqual(await yt.account(), me);
  assert.deepEqual(await createYouTube(async () => fakeCdp(() => undefined)).account(), { signedIn: false, avatar: null, name: null });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('signIn: pushes the account once as soon as sign-in is seen', async () => {
  let checks = 0;
  const launches: boolean[] = [];
  const cdp = fakeCdp((e) => (e.includes('LOGGED_IN') ? (++checks >= 3 ? { signedIn: true, avatar: 'https://a/x.png', name: null } : { signedIn: false, avatar: null, name: null }) : null));
  const pushed: any[] = [];
  const yt = createYouTube(async (l) => { launches.push(l); return cdp; }, { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(150);
  assert.deepEqual(pushed, [[{ signedIn: true, avatar: 'https://a/x.png', name: null }, false]]);
  assert.deepEqual(launches, [false]); // the baseline read connects without launching; navigation and polls reuse that connection
});

test('signIn: after the timeout pushes the latest state with timedOut', async () => {
  const cdp = fakeCdp(() => ({ signedIn: false, avatar: null, name: null }));
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 40, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(200);
  assert.deepEqual(pushed, [[{ signedIn: false, avatar: null, name: null }, true]]);
});

test('signIn: a browser that closes mid-watch is never relaunched; polling continues until the timeout', async () => {
  const launches: boolean[] = [];
  const dead: Cdp = { evaluate: async () => { throw new Error('CDP_CLOSED'); }, navigate: async () => {}, onClose() {}, close() {} };
  const pushed: any[] = [];
  const yt = createYouTube(async (l) => { launches.push(l); if (l) return dead; throw new Error('NOT_RUNNING'); },
    { signInPollMs: 5, signInTimeoutMs: 40, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(200);
  assert.deepEqual(pushed, [[{ signedIn: false, avatar: null, name: null }, true]]);
  assert.equal(launches.filter(Boolean).length, 1);
});

test('a second signIn while watching does not start a second watcher', async () => {
  const cdp = fakeCdp(() => ({ signedIn: false, avatar: null, name: null }));
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 60, onAccount: (a, t) => pushed.push(t) });
  await yt.signIn(); await yt.signIn();
  assert.equal(cdp.log.filter((l) => l === `nav ${SIGNIN_URL}`).length, 2);
  await sleep(250);
  assert.deepEqual(pushed, [true]); // one watcher, one timeout push
});

test('dispatcher: yt.signin and yt.account are routed', async () => {
  const calls: string[] = [];
  const yt: any = { signIn: async () => { calls.push('signin'); }, account: async () => ({ signedIn: false, avatar: null, name: null }) };
  const d = createDispatcher(fakeControls(), { youtube: yt });
  await d('yt.signin');
  assert.deepEqual(await d('yt.account'), { signedIn: false, avatar: null, name: null });
  assert.deepEqual(calls, ['signin']);
});

test('state() and account() never launch Chrome; if it is not running they say nothing is playing / signed out', async () => {
  const launches: boolean[] = [];
  const yt = createYouTube(async (launch) => { launches.push(launch); throw new Error('NOT_RUNNING'); });
  assert.equal(await yt.state(), null);
  assert.deepEqual(await yt.account(), { signedIn: false, avatar: null, name: null });
  assert.deepEqual(launches, [false, false]);
  await assert.rejects(yt.playPause(), /NOT_RUNNING|Chrome/); // real commands do launch (launch=true)
  assert.equal(launches[2], true);
});


const PLAYLIST_HTML = `<html><head><title>Song 2 - YouTube</title></head><body><video></video>
<ytd-playlist-panel-renderer><h3 class="title"><yt-formatted-string>Study mix</yt-formatted-string></h3><div id="items">
 <ytd-playlist-panel-video-renderer><a id="wc-endpoint" href="/watch?v=AAAAAAAAAAA&list=PL1&index=1"><span id="video-title" title="Song 1">Song 1</span></a><ytd-thumbnail-overlay-time-status-renderer><span id="text">3:45</span></ytd-thumbnail-overlay-time-status-renderer></ytd-playlist-panel-video-renderer>
 <ytd-playlist-panel-video-renderer selected><a id="wc-endpoint" href="/watch?v=BBBBBBBBBBB&list=PL1&index=2"><span id="video-title" title="Song 2">  Song 2 </span></a><ytd-thumbnail-overlay-time-status-renderer><span id="text">4:10</span></ytd-thumbnail-overlay-time-status-renderer></ytd-playlist-panel-video-renderer>
</div></ytd-playlist-panel-renderer></body></html>`;

test('STATE_JS reports the playlist panel: title, items in order, which one is playing', () => {
  const { document, window } = parseHTML(PLAYLIST_HTML);
  Object.assign(document.querySelector('video') as any, { paused: false, ended: false, currentTime: 1, duration: 250, volume: 1, muted: false });
  const s = run(STATE_JS, document, window, { href: 'https://www.youtube.com/watch?v=BBBBBBBBBBB&list=PL1' });
  assert.deepEqual(s.playlist, { title: 'Study mix', items: [
    { id: 'AAAAAAAAAAA', title: 'Song 1', duration: '3:45', current: false },
    { id: 'BBBBBBBBBBB', title: 'Song 2', duration: '4:10', current: true },
  ] });
});

test('jumpJs: clicks the playlist entry; otherwise loads that video inside the same playlist; false if neither is possible', () => {
  const { document } = parseHTML(PLAYLIST_HTML);
  let clicked = '';
  document.querySelectorAll('ytd-playlist-panel-video-renderer a').forEach((a: any) => { a.click = () => { clicked = a.getAttribute('href'); }; });
  assert.equal(run(jumpJs('AAAAAAAAAAA'), document, {}, { href: 'https://www.youtube.com/watch?v=BBBBBBBBBBB&list=PL1' }), true);
  assert.match(clicked, /v=AAAAAAAAAAA/);
  const loc: any = { href: 'https://www.youtube.com/watch?v=BBBBBBBBBBB&list=PL1' };
  assert.equal(run(jumpJs('CCCCCCCCCCC'), document, {}, loc), true);
  assert.equal(loc.href, '/watch?v=CCCCCCCCCCC&list=PL1');
  assert.equal(run(jumpJs('CCCCCCCCCCC'), document, {}, { href: 'https://www.youtube.com/watch?v=BBBBBBBBBBB' }), false);
});

test('createYouTube.jump sends the script; dispatcher validates the video id', async () => {
  const cdp = fakeCdp(() => true);
  await createYouTube(async () => cdp).jump('AAAAAAAAAAA');
  assert.match(cdp.log[0], /AAAAAAAAAAA/);
  const calls: string[] = [];
  const d = createDispatcher(fakeControls(), { youtube: { jump: async (id: string) => { calls.push(id); } } as any });
  await d('yt.jump', { videoId: 'AAAAAAAAAAA' });
  assert.deepEqual(calls, ['AAAAAAAAAAA']);
  for (const bad of [undefined, '', 'short', 'has space!!', "x'; alert(1);//"]) await assert.rejects(d('yt.jump', { videoId: bad as any }), /valid video/);
});

test('signIn: waits for the avatar after sign-in, pushing as soon as it shows', async () => {
  let checks = 0;
  const cdp = fakeCdp(() => (++checks >= 3 ? { signedIn: true, avatar: 'https://a/x.png', name: null } : checks === 1 ? { signedIn: false, avatar: null, name: null } : { signedIn: true, avatar: null, name: null }));
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, avatarGraceMs: 5000, onAccount: (a, t) => pushed.push([a.avatar, t]) });
  await yt.signIn();
  await sleep(150);
  assert.deepEqual(pushed, [['https://a/x.png', false]]);
});

test('signIn: avatar that never shows is pushed as null after the grace', async () => {
  let checks = 0;
  const cdp = fakeCdp(() => ({ signedIn: ++checks > 1, avatar: null, name: null })); // baseline read: signed out
  const pushed: any[] = [];
  const t0 = Date.now();
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, avatarGraceMs: 60, onAccount: (a, t) => pushed.push([a, t, Date.now() - t0]) });
  await yt.signIn();
  await sleep(250);
  assert.equal(pushed.length, 1);
  assert.deepEqual(pushed[0].slice(0, 2), [{ signedIn: true, avatar: null, name: null }, false]);
  assert.ok(pushed[0][2] >= 55, 'waited for the grace');
});

test('a second signIn during a watch restarts the full timeout, still one timer', async () => {
  const cdp = fakeCdp(() => ({ signedIn: false, avatar: null, name: null }));
  const pushed: number[] = [];
  const t0 = Date.now();
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 120, onAccount: () => pushed.push(Date.now() - t0) });
  await yt.signIn();
  await sleep(80);
  await yt.signIn();
  await sleep(300);
  assert.equal(pushed.length, 1);
  assert.ok(pushed[0] >= 190, `deadline was reset (${pushed[0]})`);
});

// --- Switch account: already signed in when the watch starts ---
const A = 'https://a/A.png', B = 'https://a/B.png';
const me = (avatar: string | null, name: string | null = null) => ({ signedIn: true, avatar, name });
const OUT = { signedIn: false, avatar: null, name: null };
const scripted = (seq: any[]) => { let i = 0; return fakeCdp(() => seq[Math.min(i++, seq.length - 1)]); };

test('switch account: the old account is not success; a different avatar is, once', async () => {
  const cdp = scripted([me(A), me(A), me(A), me(A), me(B)]); // [0] is the baseline
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(15);
  assert.deepEqual(pushed, []);
  await sleep(150);
  assert.deepEqual(pushed, [[me(B), false]]);
});

test('switch account: a signed-out poll then the same account again counts as success', async () => {
  const cdp = scripted([me(A), me(A), OUT, me(A)]);
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(150);
  assert.deepEqual(pushed, [[me(A), false]]);
});

test('switch account: nothing changes -> pushed once at the deadline as signed in, timedOut', async () => {
  const cdp = fakeCdp(() => me(A));
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 60, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(30);
  assert.deepEqual(pushed, []);
  await sleep(250);
  assert.deepEqual(pushed, [[me(A), true]]);
});

test('switch account: a baseline read that fails (browser not running) counts as signed out', async () => {
  const launches: boolean[] = [];
  const cdp = fakeCdp(() => me(A));
  const pushed: any[] = [];
  const yt = createYouTube(async (l) => { launches.push(l); if (!l) throw new Error('NOT_RUNNING'); return cdp; },
    { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(100);
  assert.deepEqual(pushed, [[me(A), false]]);
  assert.deepEqual(launches, [false, true]); // baseline read doesn't launch; the navigation launches exactly once
});

test('switch account: a second signIn keeps the original baseline', async () => {
  const cdp = scripted([me(A), me(A), me(A), me(A), me(A)]);
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 80, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn(); await yt.signIn();
  await sleep(300);
  assert.deepEqual(pushed, [[me(A), true]]);
});

const OFF = { signedIn: false, avatar: null, name: null, onYt: false };
const OUT_YT = { signedIn: false, avatar: null, name: null, onYt: true };

test('switch account: a non-YouTube page mid-redirect is unknown, not signed out -> no success, timeout push', async () => {
  const cdp = scripted([me(A), me(A), OFF, me(A)]);
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 80, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(40);
  assert.deepEqual(pushed, []);
  await sleep(250);
  assert.deepEqual(pushed, [[me(A), true]]);
});

test('switch account: a real signed-out YouTube page then the same account -> success; onYt never leaks', async () => {
  const cdp = scripted([me(A), me(A), OUT_YT, me(A)]);
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(150);
  assert.deepEqual(pushed, [[me(A), false]]);
  assert.deepEqual(await createYouTube(async () => fakeCdp(() => ({ ...me(A), onYt: true }))).account(), me(A));
});

test('switch account: baseline read off YouTube counts as signed out', async () => {
  const cdp = scripted([OFF, me(A)]);
  const pushed: any[] = [];
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 5000, avatarGraceMs: 0, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await sleep(100);
  assert.deepEqual(pushed, [[me(A), false]]);
});

test('setBrowser: dropping the old browser stops a running sign-in watch (no late timedOut push for the new one)', async () => {
  const cdp = fakeCdp(() => ({ signedIn: false, avatar: null, name: null }));
  const pushed: any[] = [];
  const choice: any = { browsers: async () => [], setBrowser: async (_id: string, drop: () => void) => { drop(); } };
  const yt = createYouTube(async () => cdp, { signInPollMs: 5, signInTimeoutMs: 60, choice, onAccount: (a, t) => pushed.push([a, t]) });
  await yt.signIn();
  await yt.setBrowser('edge' as any);
  await sleep(250);
  assert.deepEqual(pushed, []);
});
