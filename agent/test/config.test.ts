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
