import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOrCreateConfig } from '../src/config.ts';

test('config persists token and defaults port 8787', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const a = loadOrCreateConfig(dir);
  const b = loadOrCreateConfig(dir);
  assert.match(a.token, /^[0-9a-f]{32}$/);
  assert.equal(a.port, 8787);
  assert.deepEqual(a, b);
});

test('config: browser is saved and loaded; an unknown browser value is ignored', async () => {
  const { saveConfig } = await import('../src/config.ts');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const a = loadOrCreateConfig(dir);
  assert.equal(a.browser, undefined);
  saveConfig(dir, { ...a, browser: 'brave' });
  assert.equal(loadOrCreateConfig(dir).browser, 'brave');
  assert.equal(loadOrCreateConfig(dir).token, a.token);
  saveConfig(dir, { ...a, browser: 'netscape' as never });
  assert.equal(loadOrCreateConfig(dir).browser, undefined);
});

test('config: unknown keys survive load and saveConfig', async () => {
  const { saveConfig } = await import('../src/config.ts');
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ token: 'a'.repeat(32), port: 9000, future: { x: 1 }, browser: 'edge' }));
  const c = loadOrCreateConfig(dir) as Record<string, unknown>;
  assert.deepEqual(c.future, { x: 1 });
  saveConfig(dir, c as never);
  assert.deepEqual((loadOrCreateConfig(dir) as Record<string, unknown>).future, { x: 1 });
});

test('config: a damaged alerts block falls back to defaults and keeps the token', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  for (const alerts of ['nonsense', null, { hot: { limit: 'x' } }]) {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ token: 'b'.repeat(32), port: 9000, alerts }));
    const c = loadOrCreateConfig(dir);
    assert.equal(c.token, 'b'.repeat(32));
    assert.equal(c.alerts?.hot.limit, 90);
  }
});

test('config: saving alerts keeps everything else, and a failed write leaves the old file whole', async () => {
  const { saveConfig } = await import('../src/config.ts');
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ token: 'c'.repeat(32), port: 9000, browser: 'edge', future: 1 }));
  const c = loadOrCreateConfig(dir);
  assert.equal(c.alerts, undefined);
  const alerts = { hot: { on: false, limit: 80 }, low: { on: true, limit: 30 }, charged: { on: true, limit: 80 }, power: { on: true } };
  saveConfig(dir, { ...c, alerts });
  assert.deepEqual(loadOrCreateConfig(dir), { token: 'c'.repeat(32), port: 9000, browser: 'edge', future: 1, alerts });
  assert.equal(existsSync(join(dir, 'config.json.tmp')), false);
  const before = readFileSync(join(dir, 'config.json'), 'utf8');
  mkdirSync(join(dir, 'config.json.tmp')); // the temporary file can't be written
  assert.throws(() => saveConfig(dir, { ...c, port: 1 }));
  assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), before);
});

test('config: saveConfig replaces the file rather than rewriting it', async () => {
  const { saveConfig } = await import('../src/config.ts');
  const { statSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const c = loadOrCreateConfig(dir);
  const before = statSync(join(dir, 'config.json')).ino;
  saveConfig(dir, c);
  assert.notEqual(statSync(join(dir, 'config.json')).ino, before);
});

test('config: a BOM is not damage', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json'), '\uFEFF' + JSON.stringify({ token: 'd'.repeat(32), port: 9000 }));
  assert.equal(loadOrCreateConfig(dir).token, 'd'.repeat(32));
});

test('config: an empty or damaged file is kept aside, and a whole temporary one is used instead', async (t) => {
  const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
  const said: string[] = [];
  t.mock.method(console, 'warn', (m: unknown) => said.push(String(m)));
  t.mock.method(console, 'log', (m: unknown) => said.push(String(m)));
  const token = 'e'.repeat(32), good = JSON.stringify({ token, port: 9000 });
  for (const bad of ['', `{"token":"${token}","po`]) {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'config.json'), bad);
    writeFileSync(join(dir, 'config.json.tmp'), good);
    assert.deepEqual(loadOrCreateConfig(dir), { token, port: 9000 });
    assert.equal(readFileSync(join(dir, 'config.bad.json'), 'utf8'), bad);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), good);
    assert.equal(existsSync(join(dir, 'config.json.tmp')), false);
  }
  for (const tmp of [undefined, '{', '{"port":1}']) {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    const bad = `{"token":"${token}","po`;
    writeFileSync(join(dir, 'config.json'), bad);
    if (tmp !== undefined) writeFileSync(join(dir, 'config.json.tmp'), tmp);
    assert.notEqual(loadOrCreateConfig(dir).token, token);
    assert.equal(readFileSync(join(dir, 'config.bad.json'), 'utf8'), bad);
  }
  assert.ok(said.length > 0);
  assert.ok(!said.join().includes(token));
});
