import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApps, fakeAppSource, type AppEntry, type AppSource } from '../src/apps.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { CMDS } from '../src/protocol.ts';

const NOT_LISTED = "That program isn't in the list. Refresh and try again.";

// A source over a hand-made list that counts how it is used.
const src = (entries: AppEntry[], delayMs = 0) => {
  const s = { scans: 0, iconCalls: [] as string[][], opened: [] as string[], entries };
  const source: AppSource = {
    scan: async () => { s.scans++; if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); return s.entries; },
    icons: async (ids) => { s.iconCalls.push(ids); return Object.fromEntries(ids.map((i) => [i, `data:image/png;base64,${i}`])); },
    open: async (id) => { s.opened.push(id); },
  };
  return { s, source };
};
const e = (id: string, name = id): AppEntry => ({ id, name });

test('list returns entries sorted by name (case-insensitive), de-duplicated by id, and caches for 5 minutes; refresh=true scans again', async () => {
  const { s, source } = src([e('b', 'beta'), e('a', 'Alpha'), e('c', 'Charlie'), e('a', 'Alpha again')]);
  let t = 0;
  const hub = createApps({ source, now: () => t });
  assert.deepEqual((await hub.list()).map((x) => x.id), ['a', 'b', 'c']);
  t = 299_999; await hub.list();
  assert.equal(s.scans, 1);
  t = 300_001; await hub.list();
  assert.equal(s.scans, 2);
  await hub.list(true);
  assert.equal(s.scans, 3);
});

test('two simultaneous list calls share one scan', async () => {
  const { s, source } = src([e('a')], 30);
  const hub = createApps({ source });
  const [x, y] = await Promise.all([hub.list(), hub.list(true)]);
  assert.equal(s.scans, 1);
  assert.deepEqual(x, y);
});

test('icons only answers ids from the last scan (unknown ids come back null), at most 24 per call, and serves repeats from memory', async () => {
  const { s, source } = src([e('a'), e('b')]);
  const hub = createApps({ source });
  await hub.list();
  const r = await hub.icons(['a', 'zzz']);
  assert.deepEqual(r, { a: 'data:image/png;base64,a', zzz: null });
  assert.deepEqual(s.iconCalls, [['a']]);
  await hub.icons(['a', 'b']);
  assert.deepEqual(s.iconCalls, [['a'], ['b']]);
  await hub.icons(['a', 'b']);
  assert.equal(s.iconCalls.length, 2);
});

test('icons rejects more than 24 ids', async () => {
  const { source } = src([e('a')]);
  const hub = createApps({ source });
  await assert.rejects(hub.icons(Array.from({ length: 25 }, (_, i) => `i${i}`)), /Which programs\?/);
});

test('open launches only an id from the last scan (scanning first if there has been none)', async () => {
  const { s, source } = src([e('a'), e('C:\\x y\\b')]);
  const hub = createApps({ source });
  await hub.open('C:\\x y\\b');
  assert.equal(s.scans, 1);
  assert.deepEqual(s.opened, ['C:\\x y\\b']);
});

test('open with an id that is not in the scan (a path, "calc.exe", "x & del y") rejects with "That program isn\'t in the list. Refresh and try again." and launches nothing', async () => {
  const { s, source } = src([e('a')]);
  const hub = createApps({ source });
  for (const bad of ['C:\\Windows\\System32\\cmd.exe', 'calc.exe', 'x & del y', '']) {
    await assert.rejects(hub.open(bad), { message: NOT_LISTED });
  }
  assert.deepEqual(s.opened, []);
});

test('after a refresh drops an id, open of that id is rejected', async () => {
  const { s, source } = src([e('a'), e('b')]);
  const hub = createApps({ source });
  await hub.list();
  s.entries = [e('a')];
  await hub.list(true);
  await assert.rejects(hub.open('b'), { message: NOT_LISTED });
  await hub.open('a');
  assert.deepEqual(s.opened, ['a']);
});

test('fakeAppSource: about 14 apps, an id with a space and backslash, two icons, records opens', async () => {
  const f = fakeAppSource();
  const all = await f.scan();
  assert.ok(all.length >= 12 && all.length <= 16);
  assert.ok(all.some((x) => x.id.includes(' ') && x.id.includes('\\')));
  const ic = await f.icons(all.map((x) => x.id));
  assert.equal(Object.values(ic).filter((v) => v).length, 2);
  await f.open(all[0].id);
  assert.deepEqual(f.opened, [all[0].id]);
});

test('dispatcher: apps.* validate their arguments with the plain-language errors and a missing hub says so', async () => {
  const { s, source } = src([e('a')]);
  const d = createDispatcher(fakeControls(), { apps: createApps({ source }) });
  assert.deepEqual(await d('apps.list'), [e('a')]);
  await d('apps.list', { refresh: true });
  assert.equal(s.scans, 2);
  assert.deepEqual(await d('apps.icons', { appIds: ['a'] }), { a: 'data:image/png;base64,a' });
  for (const appIds of [undefined, [], 'a', [1], [''], ['x'.repeat(301)], Array.from({ length: 25 }, () => 'a')]) {
    await assert.rejects(d('apps.icons', { appIds: appIds as any }), { message: 'Which programs?' });
  }
  for (const appId of [undefined, '', 5, 'x'.repeat(301)]) {
    await assert.rejects(d('apps.open', { appId: appId as any }), { message: 'Which program?' });
  }
  await assert.rejects(d('apps.open', { appId: 'nope' }), { message: NOT_LISTED });
  await d('apps.list'); // list ok; open works for a scanned id
  await d('apps.open', { appId: 'a' });
  assert.deepEqual(s.opened, ['a']);
  const none = createDispatcher(fakeControls());
  for (const c of ['apps.list', 'apps.icons', 'apps.open'] as const) await assert.rejects(none(c, { appIds: ['a'], appId: 'a' }), { message: 'Apps are not available on this laptop.' });
});

test('protocol: CMDS has the three apps commands', () => {
  for (const c of ['apps.list', 'apps.icons', 'apps.open']) assert.ok((CMDS as readonly string[]).includes(c));
});

test('icons on a cold cache awaits a scan first, so a known id gets its icon rather than a premature null', async () => {
  const { s, source } = src([e('a')], 20);
  const hub = createApps({ source });
  assert.deepEqual(await hub.icons(['a', 'zzz']), { a: 'data:image/png;base64,a', zzz: null });
  assert.equal(s.scans, 1);
});

test('icon extraction is serialised: concurrent icons calls run source.icons one at a time', async () => {
  let running = 0, peak = 0;
  const source: AppSource = {
    scan: async () => [e('a'), e('b'), e('c')],
    icons: async (ids) => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 20)); running--; return Object.fromEntries(ids.map((i) => [i, 'data:image/png;base64,x'])); },
    open: async () => {},
  };
  const hub = createApps({ source });
  await hub.list();
  await Promise.all([hub.icons(['a']), hub.icons(['b']), hub.icons(['c'])]);
  assert.equal(peak, 1);
});

test('a failed icon extraction does not block the queue for the next call', async () => {
  let n = 0;
  const source: AppSource = { scan: async () => [e('a'), e('b')], icons: async (ids) => { if (n++ === 0) throw new Error('boom'); return { [ids[0]]: 'data:image/png;base64,ok' }; }, open: async () => {} };
  const hub = createApps({ source });
  await hub.list();
  await assert.rejects(hub.icons(['a']), { message: 'boom' });
  assert.deepEqual(await hub.icons(['b']), { b: 'data:image/png;base64,ok' });
});
