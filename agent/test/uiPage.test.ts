import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const read = (name: string) => readFileSync(new URL(`../src/ui/page/${name}`, import.meta.url), 'utf8');
const html = read('index.html'), css = read('app.css'), js = read('app.js');

test('window page: title, the pages, and only its own files', () => {
  const { document } = parseHTML(html);
  assert.equal(document.querySelector('title')?.textContent, 'Rabtix'); // the tray helper finds the window by it
  assert.deepEqual([...document.querySelectorAll('nav [data-page]')].map((b) => b.textContent), ['Home', 'Files', 'Copies', 'Settings']);
  assert.deepEqual([...document.querySelectorAll('[data-view]')].map((v) => v.getAttribute('data-view')), ['overview', 'phones', 'files', 'copies', 'settings']);
  assert.deepEqual([...document.querySelectorAll('script')].map((s) => s.getAttribute('src')), ['app.js']); // the CSP allows no inline script
  assert.equal(document.querySelectorAll('style, [style]').length, 0);
  assert.doesNotMatch(css + js, /@import|url\(\s*['"]?https?:/);
});

test('window page: the fonts it names are bundled, with their licence', () => {
  const server = readFileSync(new URL('../src/ui/server.ts', import.meta.url), 'utf8');
  const asked = [...css.matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) => m[1]);
  assert.equal(asked.length, 3);
  for (const url of asked) {
    const served = new RegExp(`'/${url}': \\['([^']+)'`).exec(server);
    assert.ok(served && read(served[1]).startsWith('wOF2'), url);
  }
  assert.match(read('fonts/OFL.txt'), /Open Font License/i);
  assert.match(server, /font-src 'self'/);
});

test('window page: nothing from the laptop or phone is put in as markup', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test('window page: every element the script asks for is there', () => {
  const ids = new Set([...parseHTML(html).document.querySelectorAll('[id]')].map((e) => e.id));
  for (const [, id] of js.matchAll(/(?:\$|set)\('([a-z][a-z-]*)'[),]/g)) assert.ok(ids.has(id), `#${id}`);
});

test('window page: says which window it is, closes when told, says goodbye, opens on the page asked for', async () => {
  const { window, document } = parseHTML(html);
  const calls: { url: string; o: any }[] = [], listeners: Record<string, () => void> = {};
  let closed = false, answer: any = { closeWindow: true };
  (document as any).addEventListener = () => {};
  runInNewContext(js, {
    document, location: { hash: '#k=abc123/phones', pathname: '/' }, history: { replaceState: () => {} },
    sessionStorage: { d: {} as any, setItem(k: string, v: string) { this.d[k] = v; }, getItem(k: string) { return this.d[k] ?? null; } },
    window: { close: () => { closed = true; } }, addEventListener: (n: string, f: () => void) => { listeners[n] = f; },
    fetch: async (url: string, o: any) => { calls.push({ url, o }); return { status: 200, ok: true, json: async () => answer }; },
    setTimeout: () => 0, clearTimeout: () => {}, AbortSignal, crypto, navigator: {},
  });
  await new Promise((r) => setImmediate(r));
  const id = calls[0].o.headers['X-Rabtix-Window'];
  assert.match(id, /^[\w-]{8,}$/);
  assert.equal(calls[0].o.headers['X-Rabtix-Key'], 'abc123');
  assert.ok(closed);
  assert.match(document.getElementById('message')!.textContent!, /close this window/);
  listeners.pagehide();
  const bye = calls.at(-1)!;
  assert.equal(bye.url, '/api/bye');
  assert.equal(bye.o.keepalive, true);
  assert.deepEqual(JSON.parse(bye.o.body), { id });
  void window;
});

// A page wired to a pretend laptop: what it posts and uploads is written down in order.
const base = () => ({
  version: '0.12.0', name: 'L', phones: 1, background: 0, reading: null, temps: [], playing: null, files: [],
  settings: { startup: null, alerts: { hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: true, limit: 90 }, power: { on: true }, hidden: { on: true } }, browser: '', browsers: [] },
  transfers: [] as any[], room: { drive: 'C:', folder: 'Downloads\\Rabtix', free: 90194313216 },
  can: { files: true, link: true, ring: true, why: {} as any }, ring: 'off',
  clips: { on: false, items: [] as any[] }, look: { theme: 'mint', mode: 'system', photo: null as number | null }, widget: false, folderChanged: false,
});
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
async function start(over: Partial<ReturnType<typeof base>> = {}, store: Record<string, string> = {}, { hash = '#k=abc', still = false } = {}) {
  const { window, document } = parseHTML(html);
  const frames: ((t: number) => void)[] = [], location = { hash, pathname: '/' };
  const draw: any = new Proxy({}, { get: (t: any, k) => t[k] ?? (() => {}), set: (t: any, k, v) => ((t[k] = v), true) });
  Object.assign((document.getElementById('stream') as any), { getContext: () => draw });
  Object.defineProperty(document.getElementById('browser') as any, 'value', { value: '', writable: true }); // linkedom's can only be read
  const calls: [string, any][] = [], timers: { f: () => void; ms: number }[] = [], uploads: any[] = [], on: Record<string, (e: any) => void> = {};
  const state = { ...base(), ...over };
  (document as any).addEventListener = (n: string, f: any) => { on[n] = f; };
  class XHR {
    upload: any = {}; status = 200; responseText = '{"ok":true}'; url = ''; headers: Record<string, string> = {}; aborted = false; onload: any; onerror: any; onabort: any;
    open(_m: string, u: string) { this.url = u; }
    setRequestHeader(k: string, v: string) { this.headers[k] = v; }
    send() { uploads.push(this); calls.push([this.url.slice(5), null]); }
    abort() { this.aborted = true; this.onabort?.(); }
  }
  runInNewContext(js, {
    document, location, history: { replaceState: () => {} },
    sessionStorage: { getItem: () => 'abc', setItem() {} },
    requestAnimationFrame: (f: (t: number) => void) => frames.push(f), cancelAnimationFrame: () => { frames.length = 0; },
    matchMedia: (q: string) => ({ matches: still && q.includes('reduced-motion'), addEventListener() {} }),
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
    window: { close() {} }, addEventListener: (n: string, f: any) => { on[n] = f; }, XMLHttpRequest: XHR,
    fetch: async (url: string, o: any) => {
      if (url === '/api/state') return { status: 200, ok: true, json: async () => structuredClone(state) };
      calls.push([url.slice(5), o.body ? JSON.parse(o.body) : null]);
      const data = url === '/api/send/drop' ? { drop: 'd1' } : url === '/api/send/drop/done' ? { id: 'x' } : url === '/api/code' ? { svg: '', code: '' } : undefined;
      return { status: 200, ok: true, json: async () => ({ ok: true, data }) };
    },
    setTimeout: (f: () => void, ms: number) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: () => {}, AbortSignal, crypto, navigator: {},
    Option: class {},
  });
  await tick();
  const $ = (id: string) => document.getElementById(id) as any;
  const fire = (e: any, type: string, extra: object = {}) => e.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), extra));
  const poll = async () => { on.visibilitychange(undefined); await tick(); };
  const button = (name: string, root: any = document) => [...root.querySelectorAll('button')].find((b: any) => b.textContent === name) as any;
  const drop = async (files: any[], items?: any[]) => { on.drop({ preventDefault() {}, dataTransfer: { types: ['Files'], files, items } }); await tick(); };
  const hashed = async (to: string) => { location.hash = to; on.hashchange(undefined); await tick(); };
  const shown = () => (document.querySelector('[data-view]:not([hidden])') as any).getAttribute('data-view');
  return { document, state, calls, uploads, timers, store, frames, on, $, fire, poll, button, drop, hashed, shown };
}
const transfer = (o: object) => ({ id: 'a1', dir: 'in', phone: 'Pixel', state: 'asking', files: [{ name: 'a.txt', size: 5 }], count: 1, total: 5, done: 0, rate: null, left: null, ...o });

test('window page: an offer shows names as text, and Receive posts once even when double-clicked', async () => {
  const name = '<b>x</b>‮gpj.exe';
  const p = await start({ transfers: [transfer({ files: [{ name, size: 5 }], secondsLeft: 90 })] });
  assert.ok(p.$('offers').textContent.includes(name));
  assert.equal(p.document.querySelectorAll('#offers b b, #transfers b b').length, 0);
  assert.match(p.$('offers').textContent, /90 s/);
  const yes = p.button('Receive');
  p.fire(yes, 'click'); p.fire(yes, 'click');
  await tick();
  assert.deepEqual(p.calls, [['transfers/answer', { id: 'a1', accept: true }]]);
  assert.equal(p.timers.at(-1)!.ms, 700);
});

test('window page: rate and time, a row updated in place, finished ones say how', async () => {
  const run = transfer({ dir: 'out', state: 'running', total: 100 * 1048576, done: 42 * 1048576, rate: 18 * 1048576, left: 100 });
  const p = await start({ transfers: [run] });
  const row = p.$('transfers').children[0];
  assert.match(row.textContent, /42% · 18 MB\/s · 2 min left/);
  const cancel = p.button('Cancel', row);
  p.state.transfers = [{ ...run, done: 90 * 1048576, rate: 1.5 * 1048576, left: 7 }];
  await p.poll();
  assert.equal(p.$('transfers').children[0], row);
  assert.equal(p.button('Cancel', row), cancel);
  assert.match(row.textContent, /90% · 1\.5 MB\/s · 7 s left/);
  p.state.transfers = [{ ...run, state: 'failed', error: "The laptop couldn't save that file.", left: 4000 }];
  await p.poll();
  assert.match(row.textContent, /couldn't save/);
  assert.ok(cancel.hidden);
  assert.equal(p.$('clear').hidden, false);
  assert.equal(p.timers.at(-1)!.ms, 2000);
});

test('window page: buttons that cannot work are off and say why', async () => {
  const why = { files: 'Update Rabtix on your phone first.', link: 'Update Rabtix on your phone first.', ring: "Your phone isn't on this Wi-Fi right now." };
  const p = await start({ can: { files: false, link: false, ring: false, why } });
  for (const id of ['send-files', 'link-send', 'ring']) assert.equal(p.$(id).disabled, true, id);
  assert.equal(p.$('files-why').textContent, why.files);
  assert.equal(p.$('link-why').textContent, why.link);
  assert.equal(p.$('ring-why').textContent, why.ring);
  p.fire(p.$('ring'), 'click');
  await p.drop([{ name: 'a', size: 1 }]);
  assert.deepEqual(p.calls, []);
});

test('window page: ring, then stop, then found', async () => {
  const p = await start();
  p.fire(p.$('ring'), 'click');
  await tick();
  p.state.ring = 'ringing';
  await p.poll();
  assert.equal(p.$('ring').textContent, 'Stop ringing');
  p.fire(p.$('ring'), 'click');
  await tick();
  p.state.ring = 'found';
  await p.poll();
  assert.equal(p.$('ring-why').textContent, 'Found it');
  assert.deepEqual(p.calls, [['ring', { on: true }], ['ring', { on: false }]]);
});

test('window page: dropping two files uploads one after the other, then asks the phone', async () => {
  const p = await start();
  await p.drop([{ name: 'a', size: 1 }, { name: 'b', size: 2 }]);
  assert.match(p.$('preparing').textContent, /Getting ready/);
  assert.equal(p.uploads.length, 1);
  assert.equal(p.uploads[0].headers['X-Rabtix-Key'], 'abc');
  p.uploads[0].onload(); await tick();
  p.uploads[1].onload(); await tick();
  assert.deepEqual(p.calls, [['send/drop', { files: [{ name: 'a', size: 1 }, { name: 'b', size: 2 }] }], ['send/drop/d1/0', null], ['send/drop/d1/1', null], ['send/drop/done', { drop: 'd1' }]]);
  assert.equal(p.$('preparing').hidden, true);
});

test('window page: Cancel in the middle of an upload stops it and deletes the copies', async () => {
  const p = await start();
  await p.drop([{ name: 'a', size: 1 }, { name: 'b', size: 2 }]);
  p.fire(p.$('drop-cancel'), 'click');
  await tick();
  assert.ok(p.uploads[0].aborted);
  assert.equal(p.uploads.length, 1);
  assert.deepEqual(p.calls.at(-1), ['send/drop/cancel', { drop: 'd1' }]);
  assert.equal(p.$('preparing').hidden, true);
});

test('window page: a dropped folder is refused', async () => {
  const p = await start();
  await p.drop([{ name: 'dir', size: 0 }], [{ webkitGetAsEntry: () => ({ isDirectory: true }) }]);
  assert.deepEqual(p.calls, []);
  assert.equal(p.$('toast').textContent, "Rabtix can't send folders. Zip it first.");
});

test('window page: copies are text, links send, the look is applied and remembered', async () => {
  const p = await start({ clips: { on: true, items: [{ id: 'c1', at: Date.now(), kind: 'text', text: '<img src=x>' }] }, look: { theme: 'violet', mode: 'light', photo: null } });
  assert.ok(p.$('clips').textContent.includes('<img src=x>'));
  assert.equal(p.$('clips').querySelectorAll('img:not([hidden])').length, 0);
  p.fire(p.button('Send to phone', p.$('clips')), 'click');
  p.fire(p.button('Copy', p.$('clips')), 'click');
  p.$('link').value = 'https://example.com';
  p.fire(p.$('link-form'), 'submit');
  await tick();
  assert.deepEqual(p.calls, [['clips/send', { id: 'c1' }], ['clips/copy', { id: 'c1' }], ['link', { url: 'https://example.com' }]]);
  const root = p.document.documentElement as any;
  assert.deepEqual([root.getAttribute('data-theme'), root.getAttribute('data-mode')], ['violet', 'light']);
  assert.equal(JSON.parse(p.store['dashy-look']).theme, 'violet');
  const q = await start({ look: undefined as any }, p.store);
  assert.equal((q.document.documentElement as any).getAttribute('data-theme'), 'violet');
});

const running = (o: object = {}) => transfer({ dir: 'out', state: 'running', total: 100 * 1048576, done: 42 * 1048576, rate: 18 * 1048576, left: 110, ...o });

test('home: the middle shows the newest moving file, and how many more', async () => {
  const p = await start({ transfers: [running(), running({ id: 'a2' }), running({ id: 'a3', state: 'waiting' })] });
  assert.equal(p.shown(), 'overview');
  assert.equal(p.$('flow-name').textContent, 'a.txt');
  assert.equal(p.$('flow-state').textContent, '42%, 18 MB a second, 2 minutes left');
  assert.equal(p.$('stream').getAttribute('aria-label'), 'a.txt: 42% sent to your phone');
  assert.equal(p.$('flow-more').textContent, 'and 2 more');
  p.fire(p.$('flow-cancel'), 'click');
  await tick();
  assert.deepEqual(p.calls, [['transfers/cancel', { id: 'a1' }]]);
  p.fire(p.$('flow-more'), 'click');
  assert.equal(p.shown(), 'files');
});

test('home: a file from the phone says so, and one that arrives is named for a moment', async () => {
  const p = await start({ transfers: [running({ dir: 'in' })] });
  assert.equal(p.$('stream').getAttribute('aria-label'), 'a.txt: 42% received from your phone');
  p.state.transfers = [running({ dir: 'in', state: 'done', done: 100 * 1048576 })];
  await p.poll();
  assert.equal(p.$('flow-state').textContent, 'Saved');
  assert.ok(p.$('flow-cancel').hidden);
  p.timers.find((t) => t.ms === 6000)!.f();
  assert.equal(p.$('flow-name').textContent, '');
});

test('home: frames are asked for only while a file moves where it can be seen, and never with reduced motion', async () => {
  const idle = await start();
  assert.equal(idle.frames.length, 0);
  const p = await start({ transfers: [running()] });
  assert.equal(p.frames.length, 1);
  p.fire(p.document.querySelector('nav [data-page="files"]'), 'click');
  assert.equal(p.frames.length, 0);
  p.fire(p.document.querySelector('nav [data-page="overview"]'), 'click');
  assert.equal(p.frames.length, 1);
  (p.document as any).hidden = true;
  await p.poll();
  assert.equal(p.frames.length, 0);
  assert.equal((await start({ transfers: [running()] }, {}, { still: true })).frames.length, 0);
});

test('home: the phone picture says what is there', async () => {
  const p = await start({ phones: 0 }, {}, { hash: '#k=abc/link' });
  assert.equal(p.$('phone-name').textContent, 'Add a phone');
  assert.ok(p.$('phone-drop').hidden);
  p.fire(p.$('phone'), 'click');
  assert.equal(p.shown(), 'phones');
  const away = await start({ phones: 0, background: 1, phoneName: 'Reno8' } as object);
  assert.equal(away.shown(), 'overview', 'no pairing code for a phone that is only in the background');
  assert.deepEqual([away.$('phone-name').textContent, away.$('phone-state').textContent], ['Reno8', 'Connected in the background']);
  assert.ok(!away.$('phone-drop').hidden);
  const q = await start({ transfers: [running()] });
  assert.equal(q.$('phone-name').textContent, 'Pixel');
  assert.equal(q.$('phone-state').textContent, 'Connected');
  q.fire(q.$('phone-drop'), 'click');
  await tick();
  assert.deepEqual(q.calls, [['send/pick', {}]]);
  q.state.phones = 2;
  await q.poll();
  assert.equal(q.$('phone-name').textContent, '2 phones');
});

test('home: an offer takes the middle, and goes back on top on other pages', async () => {
  const p = await start({ transfers: [transfer({})] });
  assert.ok(p.$('mid').contains(p.$('offers')));
  assert.ok(p.$('flow').hidden);
  p.fire(p.document.querySelector('nav [data-page="copies"]'), 'click');
  assert.ok(!p.$('mid').contains(p.$('offers')));
  assert.ok(p.button('Receive', p.$('offers')));
});

test('window page: opens at #phones and #link, also when asked while open', async () => {
  const p = await start({}, {}, { hash: '#link' });
  assert.equal(p.shown(), 'overview');
  assert.equal(p.$('link-form').hidden, false);
  await p.hashed('#phones');
  assert.equal(p.shown(), 'phones');
  await p.hashed('#link');
  assert.deepEqual([p.shown(), p.$('link-form').hidden], ['overview', false]);
  p.fire(p.$('link-close'), 'click');
  assert.equal(p.$('link-form').hidden, true);
  assert.equal((await start({}, {}, { hash: '#k=abc/phones' })).shown(), 'phones');
});

test('window page: away from home has its switches, says how it goes, and asks when a phone wants control', async () => {
  const none = await start();
  assert.equal((none.document.getElementById('away-card') as any).hidden, true); // an older program says nothing of it
  const { document } = parseHTML(html);
  assert.ok(document.querySelector('#away[role=switch]') && document.querySelector('#away-ask[role=switch]'));
  assert.ok(document.querySelector('dialog#away-q button[value=yes]') && document.querySelector('dialog#away-q button[value=no]'));
});
