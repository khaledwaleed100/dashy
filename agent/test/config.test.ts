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
