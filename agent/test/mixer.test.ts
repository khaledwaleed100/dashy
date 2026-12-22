import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMixer, fakeMixerSource, type MixerSource } from '../src/mixer.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { CMDS, type MixerApp } from '../src/protocol.ts';

const GONE = "That program isn't playing sound any more.";
const OFF = "Sound by app isn't available on this laptop.";
const row = (app: string, name: string, active = true, volume = 50, muted = false): MixerApp => ({ app, name, volume, muted, active });

const src = (rows: MixerApp[] | null) => {
  const s = { rows, sets: [] as [string, number][], mutes: [] as string[] };
  const source: MixerSource = {
    list: async () => s.rows,
    set: async (app, level) => { s.sets.push([app, level]); return !!s.rows?.some((r) => r.app === app); },
    mute: async (app) => { s.mutes.push(app); const r = s.rows?.find((x) => x.app === app); if (!r) return null; r.muted = !r.muted; return r.muted; },
  };
  return { s, source };
};

test('list: active first, then by name ignoring case; the source array is not mutated', async () => {
  const rows = [row('b', 'beta', false), row('c', 'Charlie'), row('a', 'alpha', false), row('d', 'Delta')];
  const before = rows.map((r) => r.app);
  const { source } = src(rows);
  const out = await createMixer({ source }).list();
  assert.deepEqual(out!.map((r) => r.app), ['c', 'd', 'a', 'b']);
  assert.deepEqual(rows.map((r) => r.app), before);
});

test('list: null when the audio API is unavailable', async () => {
  assert.equal(await createMixer({ source: src(null).source }).list(), null);
});

test('set: unknown program, unavailable API, and rounding/clamping of the level', async () => {
  const { s, source } = src([row('chrome', 'Chrome')]);
  const hub = createMixer({ source });
  await assert.rejects(hub.set('gone', 10), (e: Error) => e.message === GONE);
  await hub.set('chrome', 33.6);
  await hub.set('chrome', 250);
  await hub.set('chrome', -4);
  assert.deepEqual(s.sets.filter((x) => x[0] === 'chrome').map((x) => x[1]), [34, 100, 0]);
  s.rows = null;
  await assert.rejects(hub.set('chrome', 10), (e: Error) => e.message === OFF);
  await assert.rejects(hub.mute('chrome'), (e: Error) => e.message === OFF);
});

test('mute: returns the new state; unknown program rejects', async () => {
  const hub = createMixer({ source: src([row('chrome', 'Chrome')]).source });
  assert.equal(await hub.mute('chrome'), true);
  assert.equal(await hub.mute('chrome'), false);
  await assert.rejects(hub.mute('gone'), (e: Error) => e.message === GONE);
});

test('fake source: three programs, one inactive, mutable', async () => {
  const hub = createMixer({ source: fakeMixerSource() });
  const l = (await hub.list())!;
  assert.equal(l.length, 3);
  assert.equal(l.filter((r) => !r.active).length, 1);
  await hub.set(l[0].app, 12);
  assert.equal(await hub.mute(l[0].app), true);
  const after = (await hub.list())!.find((r) => r.app === l[0].app)!;
  assert.equal(after.volume, 12);
  assert.equal(after.muted, true);
});

test('dispatcher: mixer commands, bad arguments, missing hub', async () => {
  assert.ok(['mixer.list', 'mixer.set', 'mixer.mute'].every((c) => (CMDS as readonly string[]).includes(c)));
  const { s, source } = src([row('chrome', 'Chrome')]);
  const d = createDispatcher(fakeControls(), { mixer: createMixer({ source }) });
  assert.deepEqual(await d('mixer.list'), [row('chrome', 'Chrome')]);
  await d('mixer.set', { app: 'chrome', level: 20 });
  assert.deepEqual(s.sets, [['chrome', 20]]);
  assert.equal(await d('mixer.mute', { app: 'chrome' }), true);
  for (const app of [undefined, '', 5 as any, 'x'.repeat(201)]) {
    await assert.rejects(d('mixer.set', { app, level: 5 }), (e: Error) => e.message === 'Which program?');
    await assert.rejects(d('mixer.mute', { app }), (e: Error) => e.message === 'Which program?');
  }
  await assert.rejects(d('mixer.set', { app: 'chrome', level: 101 }), /0 and 100/);
  await assert.rejects(d('mixer.set', { app: 'chrome' }), /0 and 100/);
  const none = createDispatcher(fakeControls());
  for (const c of ['mixer.list', 'mixer.set', 'mixer.mute'] as const) await assert.rejects(none(c, { app: 'a', level: 1 }), (e: Error) => e.message === OFF);
});
