import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusOf } from '../src/watchers.ts';
import { parseClientMsg } from '../src/protocol.ts';
import type { Reading } from '../src/collect.ts';

const reading = (p: Partial<Reading> = {}): Reading => ({ t: 1_000_000, cpu: 12, cpuTemp: 61, gpu: 3, gpuTemp: 70, ram: 40, battery: { percent: 55, plugged: false }, ...p });
const nothing = { cpu: null, temp: null, battery: null, plugged: null };

test('status: the hottest temperature, battery and plugged', () => {
  assert.deepEqual(statusOf(reading(), 1_000_000), { cpu: 12, temp: 70, battery: 55, plugged: false });
});

test('status: null where unknown', () => {
  assert.deepEqual(statusOf(reading({ cpuTemp: null, gpuTemp: null, battery: null }), 1_000_000), { cpu: 12, temp: null, battery: null, plugged: null });
  assert.equal(statusOf(reading({ gpuTemp: null }), 1_000_000).temp, 61);
  assert.equal(statusOf(reading({ battery: { percent: 5, plugged: null } }), 1_000_000).plugged, null);
  assert.deepEqual(statusOf(null, 1_000_000), nothing);
});

test('status: an old reading (the laptop slept, or the clock jumped) is not passed off as current', () => {
  assert.deepEqual(statusOf(reading(), 1_000_000 + 3 * 3_600_000), nothing);
  assert.deepEqual(statusOf(reading(), 1_000_000 - 3_600_000), nothing);
});

test('hello: watch fields are kept only when valid', () => {
  const hello = (extra: object) => parseClientMsg(JSON.stringify({ type: 'hello', token: 'a', ...extra }));
  const plain = { type: 'hello', token: 'a' };
  assert.deepEqual(hello({ role: 'watch', since: 7, device: 'abc' }), { ...plain, role: 'watch', since: 7, device: 'abc' });
  assert.deepEqual(hello({ role: 'watch', since: 0 }), { ...plain, role: 'watch', since: 0 });
  assert.deepEqual(hello({ role: 'phone' }), plain);
  for (const since of [-1, '5', null]) assert.deepEqual(hello({ role: 'watch', since }), { ...plain, role: 'watch' });
  assert.deepEqual(parseClientMsg('{"type":"hello","token":"a","role":"watch","since":1e999}'), { ...plain, role: 'watch' });
  for (const device of ['', 'x'.repeat(65), 5]) assert.deepEqual(hello({ role: 'watch', device }), { ...plain, role: 'watch' });
  assert.deepEqual(hello({ role: 'watch', device: 'x'.repeat(64) }), { ...plain, role: 'watch', device: 'x'.repeat(64) });
});
