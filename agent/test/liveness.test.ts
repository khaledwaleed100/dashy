import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveness } from '../src/liveness.ts';

test('a socket with no pong but growing bytesRead is not terminated; with neither it is dead after deadMs', () => {
  let t = 0;
  const l = createLiveness(5000, () => t), busy = {}, silent = {};
  l.add(busy, 0); l.add(silent, 0);
  let bytes = 0;
  for (let i = 0; i < 12; i++) { // 24 s of a big upload: no pong, bytes keep coming
    t += 2000; bytes += 2_000_000;
    assert.equal(l.alive(busy, bytes), true, `busy at ${t}`);
  }
  assert.equal(l.alive(silent, 0), false, 'neither pong nor bytes: dead');
  t += 2000;
  assert.equal(l.alive(busy, bytes), true, 'bytes stopped: still within deadMs');
  t += 2000; assert.equal(l.alive(busy, bytes), true);
  t += 2000; assert.equal(l.alive(busy, bytes), false, 'more than deadMs of nothing');
});

test('a pong (heard) keeps a socket alive', () => {
  let t = 0;
  const l = createLiveness(5000, () => t), s = {};
  l.add(s, 0);
  for (let i = 0; i < 10; i++) { t += 2000; l.heard(s); assert.equal(l.alive(s, 0), true); }
  t += 5001; assert.equal(l.alive(s, 0), false);
  l.remove(s); assert.equal(l.alive(s, 0), true, 'unknown sockets are not judged');
});

test('growing bytesWritten (or a shrinking send queue) keeps a socket alive; none of the three is dead at deadMs', () => {
  let t = 0;
  const l = createLiveness(5000, () => t), slowOut = {}, draining = {}, none = {};
  l.add(slowOut, 0, 0, 3_000_000); l.add(draining, 0, 0, 3_000_000); l.add(none, 0, 0, 0);
  let written = 0, queue = 3_000_000;
  for (let i = 0; i < 12; i++) { // no pong, nothing read, a big reply trickles out
    t += 2000; written += 100_000; queue -= 200_000;
    assert.equal(l.alive(slowOut, 0, written, 3_000_000), true, `writing at ${t}`);
    assert.equal(l.alive(draining, 0, 0, queue), true, `draining at ${t}`);
    if (i < 2) assert.equal(l.alive(none, 0, 0, 0), true);
  }
  assert.equal(l.alive(none, 0, 0, 0), false, 'no pong, no bytesRead, no bytesWritten: dead');
  t += 6000;
  assert.equal(l.alive(slowOut, 0, written, 3_000_000), false, 'writing stopped for more than deadMs');
  const ping = {}; l.add(ping, 0, 0, 0); // the agent's own pings: bytesWritten grows but nothing is queued
  for (let i = 0; i < 2; i++) { t += 2000; written += 50; assert.equal(l.alive(ping, 0, written, 0), true); }
  t += 2000; written += 50;
  assert.equal(l.alive(ping, 0, written, 0), false, 'small writes with an empty queue are not life');
});
