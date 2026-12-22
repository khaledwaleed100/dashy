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

test('completed outgoing bytes or a shrinking queue are life; raw bytesWritten growth (our own pings queued behind a stall) is not', () => {
  let t = 0;
  const l = createLiveness(5000, () => t), moving = {}, draining = {}, stalled = {}, idle = {};
  l.add(moving, 0, 0, 500_000); l.add(draining, 0, 3_000_000, 3_000_000); l.add(stalled, 0, 3_000_000, 3_000_000); l.add(idle, 0, 0, 0);
  let doneBytes = 0, queue = 3_000_000, stalledW = 3_000_000, stalledQ = 3_000_000;
  for (let i = 0; i < 12; i++) {
    t += 2000; doneBytes += 100_000; queue -= 200_000; stalledW += 100; stalledQ += 100; // stalled: every ping lands in the queue
    assert.equal(l.alive(moving, 0, doneBytes + 500_000, 500_000), true, `completed bytes grow at ${t}`);
    assert.equal(l.alive(draining, 0, 3_000_000, queue), true, `queue shrinks at ${t}`);
    if (i < 2) { assert.equal(l.alive(stalled, 0, stalledW, stalledQ), true); assert.equal(l.alive(idle, 0, 0, 0), true); }
  }
  assert.equal(l.alive(stalled, 0, stalledW, stalledQ), false, 'queue only grows: dead');
  assert.equal(l.alive(idle, 0, 0, 0), false, 'nothing at all: dead');
  t += 6000;
  assert.equal(l.alive(moving, 0, doneBytes + 500_000, 500_000), false, 'progress stopped for more than deadMs');
});
