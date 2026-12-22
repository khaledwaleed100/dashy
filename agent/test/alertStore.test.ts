import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileAlertStore } from '../src/alertStore.ts';

const path = () => join(mkdtempSync(join(tmpdir(), 'alerts-')), 'alerts-state.json');

test('alert state: saved whole through a temporary file, the latest one winning', async () => {
  const file = path(), store = fileAlertStore(file);
  assert.equal(store.load(), undefined);
  store.save({ n: 1 });
  await store.flush();
  const first = statSync(file).ino;
  store.save({ n: 2 });
  store.save({ n: 3 });
  assert.equal(readFileSync(file, 'utf8'), '{"n":1}'); // saving does not block
  await store.flush();
  assert.deepEqual(fileAlertStore(file).load(), { n: 3 });
  assert.notEqual(statSync(file).ino, first);
  assert.equal(existsSync(`${file}.tmp`), false);
});

test('alert state: damaged or oversized is ignored; a failed write is kept for the next flush', async () => {
  const file = path(), store = fileAlertStore(file);
  for (const text of ['', '{"n":', JSON.stringify({ pad: 'x'.repeat(70_000) })]) {
    writeFileSync(file, text);
    assert.equal(store.load(), undefined);
  }
  mkdirSync(`${file}.tmp`);
  store.save({ n: 1 });
  await store.flush(); // does not throw
  const { rmdirSync } = await import('node:fs');
  rmdirSync(`${file}.tmp`);
  await store.flush();
  assert.deepEqual(store.load(), { n: 1 });
});
