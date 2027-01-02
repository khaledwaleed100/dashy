import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanel, panelLine } from '../src/panel.ts';
import type { UiState } from '../src/ui/api.ts';

const state = (over: Partial<UiState> = {}): UiState => ({
  version: '1', name: 'LAPTOP', phones: 1, background: 0, reading: { cpu: 12, cpuTemp: 61.6, gpu: 30, gpuTemp: null, ram: 40, battery: { percent: 78, plugged: true } },
  temps: [], playing: null, files: [], settings: { startup: null, alerts: {} as never, browser: null, browsers: [] }, transfers: [], room: null,
  can: { files: true, link: true, ring: true, why: {} }, ring: 'off', clips: { on: false, items: [] },
  look: { theme: 'sand', mode: 'system', photo: null }, widget: false, folderChanged: false, away: { on: false, ask: false, status: 'off', asking: null }, ...over,
});
const xfer = (over: object = {}) => ({ id: 'a1', dir: 'in', phone: 'Pixel 8', state: 'running', files: [{ name: 'holiday video.mp4', size: 100 }], count: 1, total: 209715200, done: 88080384, rate: 18874368, left: 120, ...over }) as UiState['transfers'][number];
const records = (line: string) => line.split('\x1e').map((r) => r.split('\x1f'));
const get = (line: string, key: string) => records(line).find((r) => r[0] === key)?.slice(1);

test('panel line: connection, stats, buttons and look', () => {
  const l = panelLine(state());
  assert.deepEqual(get(l, 'look'), ['sand', 'system', '0']);
  assert.deepEqual(get(l, 'head'), ['Your phone is connected', '1']);
  assert.deepEqual(get(l, 'stats'), ['62°', '30%', '78%']);
  assert.deepEqual(get(l, 'can'), ['1', '1', '1', 'off']);
  assert.equal(get(l, 'xfer'), undefined);
  assert.equal(get(l, 'copies'), undefined);
  const none = panelLine(state({ phones: 0, reading: null, can: { files: false, link: false, ring: false, why: {} } }));
  assert.deepEqual(get(none, 'head'), ['No phone connected', '0']);
  assert.deepEqual(get(none, 'stats'), ['–', '–', '–']);
  assert.deepEqual(get(none, 'can'), ['0', '0', '0', 'off']);
  assert.deepEqual(get(panelLine(state({ transfers: [], phoneName: 'Galaxy' })), 'head'), ['Galaxy is connected', '1']);
  assert.deepEqual(get(panelLine(state({ phones: 2 })), 'head'), ['2 phones are connected', '1']);
  assert.deepEqual(get(panelLine(state({ phones: 0, background: 1, phoneName: 'Reno8' })), 'head'), ['Reno8 is connected', '1'], 'Rabtix is in the background');
});

test('panel line: the running transfer, or the offer that waits', () => {
  const l = panelLine(state({ transfers: [xfer(), xfer({ id: 'b2' })] }));
  assert.deepEqual(get(l, 'head'), ['Pixel 8 is connected', '1']);
  assert.deepEqual(get(l, 'xfer'), ['a1', 'holiday video.mp4', '42%, 18 MB a second, 2 minutes left, and 1 more', '42', 'in', '1']);
  const offer = panelLine(state({ transfers: [xfer(), xfer({ id: 'c3', state: 'asking', secondsLeft: 20, count: 5, files: [1, 2, 3, 4, 5].map((n) => ({ name: `p${n}.jpg`, size: 1 })) })] }));
  assert.deepEqual(get(offer, 'offer'), ['c3', 'Pixel 8 wants to send 5 files', '200 MB, 20 s to answer', 'p1.jpg', 'p2.jpg', 'and 3 more']);
  assert.equal(get(offer, 'xfer'), undefined);
  assert.equal(get(panelLine(state({ transfers: [xfer({ state: 'done' })] })), 'xfer'), undefined);
  assert.equal(get(panelLine(state({ transfers: [xfer({ state: 'asking', dir: 'out' })] })), 'xfer')![5], '0');
});

test('panel line: a long file name keeps its end, a long phone name keeps "is connected"', () => {
  const l = panelLine(state({ transfers: [xfer({ phone: 'p'.repeat(40), files: [{ name: `${'n'.repeat(90)}.mp4`, size: 1 }] })] }));
  assert.equal(get(l, 'xfer')![1], `${'n'.repeat(21)}…${'n'.repeat(6)}.mp4`);
  assert.equal(get(l, 'head')![0], `${'p'.repeat(13)}… is connected`);
});

test('panel line: names are plain text on one line, and the token never goes', () => {
  const token = 'f'.repeat(32);
  const l = panelLine(state({
    transfers: [xfer({ phone: 'a\x1fb\nc', files: [{ name: 'x\u202egpj.exe' + 'y'.repeat(300), size: 1 }] })],
    clips: { on: true, items: [{ id: 'k', at: 1, kind: 'text', text: `dashy://1.2.3.4:5?t=${token}` }, { id: 't', at: 1, kind: 'text', text: 'one\r\ntwo\x1ethree' }, { id: 'p', at: 1, kind: 'image' }, { id: 'z', at: 1, kind: 'text', text: 'third' }] },
  }), token);
  assert.doesNotMatch(l, /[\r\n\u202e]/);
  assert.ok(!l.includes(token));
  assert.ok(get(l, 'xfer')![1].length <= 80);
  assert.deepEqual(records(l).filter((r) => r[0] === 'copy'), [['copy', 't', 'one two three', '1'], ['copy', 'p', 'Copied picture', '1']]);
  assert.deepEqual(get(l, 'copies'), []);
});

function harness(over: Partial<UiState> = {}) {
  const sent: string[] = [], calls: unknown[][] = [], shown: (string | undefined)[] = [], said: string[] = [];
  let now = state(over), tick: (() => void) | null = null, fail: Error | null = null, asked = 0;
  const act = (path: string) => async (body: unknown) => { calls.push([path, body]); if (fail) throw fail; };
  const panel = createPanel({
    api: { state: async () => { asked++; return now; }, actions: Object.fromEntries(['/api/send/pick', '/api/ring', '/api/transfers/answer', '/api/transfers/cancel', '/api/clips/send'].map((p) => [p, act(p)])) },
    send: (l) => { sent.push(l); return true; }, show: (p) => shown.push(p), say: (t) => said.push(t),
    every: (fn) => { tick = fn; return () => { tick = null; }; },
  });
  return { panel, sent, calls, shown, said, set: (s: Partial<UiState>) => { now = state(s); }, tick: () => tick?.(), ticking: () => !!tick, fail: (e: Error) => { fail = e; }, asked: () => asked };
}
const settle = () => new Promise((r) => setImmediate(r));

test('panel: state is asked and sent only while it is open, and only when it changed', async () => {
  const h = harness();
  assert.equal(h.asked(), 0);
  h.panel.opened(); h.panel.opened(); await settle();
  assert.equal(h.sent.length, 1);
  h.tick(); await settle();
  assert.equal(h.sent.length, 1, 'nothing new');
  h.set({ phones: 0 }); h.tick(); await settle();
  assert.equal(h.sent.length, 2);
  h.panel.closed();
  assert.equal(h.ticking(), false);
  h.panel.opened(); h.panel.closed(); await settle();
  assert.equal(h.sent.length, 2, 'a late answer is dropped');
  h.panel.once(); await settle();
  assert.equal(h.sent.length, 3);
  assert.equal(h.ticking(), false);
});

test('panel: actions are the window\'s own, and nothing happens for a closed panel', async () => {
  const h = harness();
  h.panel.action('cancel', 'a1');
  h.panel.opened(); await settle();
  for (const [a, id] of [['files'], ['ring'], ['cancel', 'a1'], ['receive', 'c3'], ['decline', 'c3'], ['copy', 't'], ['nonsense'], ['cancel']]) h.panel.action(a, id);
  h.panel.action('full'); h.panel.action('link'); h.panel.action('add');
  await settle();
  assert.deepEqual(h.calls, [['/api/send/pick', {}], ['/api/ring', { on: true }], ['/api/transfers/cancel', { id: 'a1' }], ['/api/transfers/answer', { id: 'c3', accept: true }], ['/api/transfers/answer', { id: 'c3', accept: false }], ['/api/clips/send', { id: 't' }]]);
  assert.deepEqual(h.shown, [undefined, 'link', 'phones']);
  h.set({ ring: 'ringing' }); h.tick(); await settle();
  h.panel.action('ring'); await settle();
  assert.deepEqual(h.calls.at(-1), ['/api/ring', { on: false }]);
});

test('panel: what went wrong is said, without paths', async () => {
  const h = harness();
  h.panel.opened(); await settle();
  h.fail(new Error('Update Rabtix on your phone first.'));
  h.panel.action('files'); await settle();
  h.fail(Object.assign(new Error('ENOENT: C:\\secret'), { code: 'ENOENT' }));
  h.panel.action('cancel', 'a1'); await settle();
  assert.deepEqual(h.said, ['Update Rabtix on your phone first.', "That didn't work."]);
});
