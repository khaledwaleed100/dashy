import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { parseClientMsg } from '../src/protocol.ts';
import { startServer } from '../src/server.ts';

test('parseClientMsg accepts known commands, rejects unknown / bad id', () => {
  assert.deepEqual(parseClientMsg('{"type":"cmd","id":3,"cmd":"volume.set","args":{"level":40}}'), { type: 'cmd', id: 3, cmd: 'volume.set', args: { level: 40 } });
  assert.deepEqual(parseClientMsg('{"type":"cmd","id":1,"cmd":"pc.lock"}'), { type: 'cmd', id: 1, cmd: 'pc.lock', args: undefined });
  assert.equal(parseClientMsg('{"type":"cmd","id":1,"cmd":"rm.rf"}'), null);
  assert.equal(parseClientMsg('{"type":"cmd","id":"1","cmd":"pc.lock"}'), null);
});

test('dispatcher: volume/brightness set and read back, mute toggles', async () => {
  const d = createDispatcher(fakeControls());
  await d('volume.set', { level: 40 });
  await d('brightness.set', { level: 70 });
  assert.deepEqual(await d('controls.get'), { volume: 40, muted: false, brightness: 70 });
  assert.equal(await d('mute.toggle'), true);
});

test('dispatcher rejects levels that are not integers 0-100', async () => {
  const d = createDispatcher(fakeControls());
  for (const level of [150, -1, 3.5, NaN, '5' as any, undefined as any]) {
    await assert.rejects(d('volume.set', { level }), /0 and 100/);
  }
  await assert.rejects(d('brightness.set'), /0 and 100/);
});

test('gpu.reset and pc.sleep have a cooldown', async () => {
  let t = 1000;
  const calls: string[] = [];
  const c = { ...fakeControls(), gpuReset: async () => { calls.push('gpu'); } };
  const d = createDispatcher(c, { now: () => t, cooldownMs: 5000 });
  await d('gpu.reset');
  await assert.rejects(d('gpu.reset'), /wait/);
  t += 5001;
  await d('gpu.reset');
  assert.equal(calls.length, 2);
});

const open = (port: number) => new Promise<{ ws: WebSocket; msgs: any[]; closed: Promise<void> }>((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`); const msgs: any[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  const closed = new Promise<void>((r) => ws.on('close', () => r()));
  ws.on('open', () => resolve({ ws, msgs, closed })); ws.on('error', reject);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('server: authed client gets results; failures come back as ok:false; server survives', async () => {
  const dispatch = createDispatcher({ ...fakeControls(), lock: async () => { throw new Error('boom'); } });
  const s = await startServer({ port: 0, token: 't', intervalMs: 1000, dispatch });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'hello', token: 't' }));
  c.ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'volume.set', args: { level: 33 } }));
  c.ws.send(JSON.stringify({ type: 'cmd', id: 2, cmd: 'controls.get' }));
  c.ws.send(JSON.stringify({ type: 'cmd', id: 3, cmd: 'pc.lock' }));
  c.ws.send(JSON.stringify({ type: 'cmd', id: 4, cmd: 'volume.set', args: { level: 999 } }));
  await wait(200);
  const r = (id: number) => c.msgs.find((m) => m.type === 'result' && m.id === id);
  assert.equal(r(1).ok, true);
  assert.equal(r(2).data.volume, 33);
  assert.deepEqual([r(3).ok, r(3).error], [false, 'boom']);
  assert.equal(r(4).ok, false);
  c.ws.close(); await s.close();
});

test('server: a command before hello closes the socket', async () => {
  const s = await startServer({ port: 0, token: 't', intervalMs: 1000 });
  const c = await open(s.port);
  c.ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'pc.lock' }));
  await c.closed;
  assert.equal(c.msgs.length, 0);
  await s.close();
});


test('dispatcher: sleep, shutdown and boost; sleep and shutdown have a cooldown, cancel does not', async () => {
  let t = 1000;
  const calls: string[] = [];
  const c = { ...fakeControls(), sleep: async () => { calls.push('sleep'); }, shutdown: async () => { calls.push('shutdown'); }, cancelShutdown: async () => { calls.push('cancel'); }, boost: async () => ({ freed: 123 }) };
  const d = createDispatcher(c, { now: () => t, cooldownMs: 5000 });
  await d('pc.sleep');
  await assert.rejects(d('pc.sleep'), /wait/);
  await d('pc.shutdown');
  await assert.rejects(d('pc.shutdown'), /wait/);
  await d('pc.cancelShutdown'); await d('pc.cancelShutdown');
  assert.deepEqual(await d('pc.boost'), { freed: 123 });
  assert.deepEqual(calls, ['sleep', 'shutdown', 'cancel', 'cancel']);
});

import { createPower, fakePowerSource } from '../src/power.ts';

test('dispatcher: power commands validate arguments and reach the hub', async () => {
  const d = createDispatcher(fakeControls(), { power: createPower({ source: fakePowerSource() }) });
  assert.equal(((await d('power.get')) as any).keepAwake, false);
  assert.equal(((await d('power.keepAwake', { on: true, minutes: 60, screen: true })) as any).keepAwake, true);
  assert.equal(((await d('power.keepAwake', { on: true, minutes: 0 })) as any).until, null);
  assert.equal(((await d('power.keepAwake', { on: false })) as any).keepAwake, false);
  for (const minutes of [5, '60' as any, NaN, 90]) await assert.rejects(d('power.keepAwake', { on: true, minutes }), /Pick 1 hour, 2 hours or until you turn it off\./);
  for (const on of [undefined as any, 'true' as any, 1 as any]) await assert.rejects(d('power.keepAwake', { on }), /Turn Keep awake on or off\./);
  await assert.rejects(d('power.keepAwake', { on: true, screen: 'x' as any }), /Keep screen on/);
  assert.equal(((await d('power.mode', { mode: 'performance' })) as any).mode, 'performance');
  for (const mode of [undefined as any, 'turbo', 5 as any]) await assert.rejects(d('power.mode', { mode }), /Which power mode\?/);
});

test('dispatcher: power commands without a hub say so', async () => {
  const d = createDispatcher(fakeControls());
  for (const c of ['power.get', 'power.keepAwake', 'power.mode'] as const) await assert.rejects(d(c, { on: true, mode: 'balanced' }), /Power controls are not available on this laptop\./);
});
