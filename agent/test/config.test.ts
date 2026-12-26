import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOrCreateConfig } from '../src/config.ts';

const pairSecret = '0'.repeat(64); // a file already saved by this version: its token is kept
// pairSecret and phones are random or empty here; phones.test.ts covers them
const plain = (c: object) => { const { pairSecret, phones, ...rest } = c as Record<string, unknown>; return rest; };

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
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ pairSecret, token: 'a'.repeat(32), port: 9000, future: { x: 1 }, browser: 'edge' }));
  const c = loadOrCreateConfig(dir) as Record<string, unknown>;
  assert.deepEqual(c.future, { x: 1 });
  saveConfig(dir, c as never);
  assert.deepEqual((loadOrCreateConfig(dir) as Record<string, unknown>).future, { x: 1 });
});

test('config: a damaged alerts block falls back to defaults and keeps the token', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  for (const alerts of ['nonsense', null, { hot: { limit: 'x' } }]) {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ pairSecret, token: 'b'.repeat(32), port: 9000, alerts }));
    const c = loadOrCreateConfig(dir);
    assert.equal(c.token, 'b'.repeat(32));
    assert.equal(c.alerts?.hot.limit, 90);
  }
});

test('config: saving alerts keeps everything else, and a failed write leaves the old file whole', async () => {
  const { saveConfig } = await import('../src/config.ts');
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ pairSecret, token: 'c'.repeat(32), port: 9000, browser: 'edge', future: 1 }));
  const c = loadOrCreateConfig(dir);
  assert.equal(c.alerts, undefined);
  const alerts = { hot: { on: false, limit: 80 }, low: { on: true, limit: 30 }, charged: { on: true, limit: 80 }, power: { on: true }, hidden: { on: true } };
  saveConfig(dir, { ...c, alerts });
  assert.deepEqual(plain(loadOrCreateConfig(dir)), { token: 'c'.repeat(32), port: 9000, browser: 'edge', future: 1, alerts });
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
  writeFileSync(join(dir, 'config.json'), '\uFEFF' + JSON.stringify({ pairSecret, token: 'd'.repeat(32), port: 9000 }));
  assert.equal(loadOrCreateConfig(dir).token, 'd'.repeat(32));
});

test('config: an empty or damaged file is kept aside, and a whole temporary one is used instead', async (t) => {
  const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
  const said: string[] = [];
  t.mock.method(console, 'warn', (m: unknown) => said.push(String(m)));
  t.mock.method(console, 'log', (m: unknown) => said.push(String(m)));
  const token = 'e'.repeat(32), good = JSON.stringify({ pairSecret, token, port: 9000 });
  for (const bad of ['', `{"token":"${token}","po`]) {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'config.json'), bad);
    writeFileSync(join(dir, 'config.json.tmp'), good);
    assert.deepEqual(plain(loadOrCreateConfig(dir)), { token, port: 9000 });
    assert.equal(readFileSync(join(dir, 'config.bad.json'), 'utf8'), bad);
    assert.deepEqual(plain(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))), { token, port: 9000 }); // gains the pairing secret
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

test('config: config.json gone but a whole temporary one left is used', async () => {
  const { existsSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json.tmp'), JSON.stringify({ pairSecret, token: 'f'.repeat(32), port: 9000 }));
  assert.deepEqual(plain(loadOrCreateConfig(dir)), { token: 'f'.repeat(32), port: 9000 });
  assert.equal(existsSync(join(dir, 'config.json')), true);
  assert.equal(existsSync(join(dir, 'config.json.tmp')), false);
});

test('config: earlier damaged copies are never written over, and at most 3 are kept', async (t) => {
  const { readdirSync, readFileSync, writeFileSync } = await import('node:fs');
  t.mock.method(console, 'warn', () => {});
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const kept = () => readdirSync(dir).filter((f) => f.startsWith('config.bad')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(dir, 'config.json'), `bad ${i}`);
    loadOrCreateConfig(dir);
    if (i === 2) assert.deepEqual(kept().sort(), ['bad 1', 'bad 2']);
  }
  assert.deepEqual(kept().sort(), ['bad 1', 'bad 4', 'bad 5']);
  assert.equal(readFileSync(join(dir, 'config.bad.json'), 'utf8'), 'bad 1');
});

test('config: a file that cannot be read is tried again, then stops Rabtix without making a new token', async () => {
  const { existsSync, readdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const good = JSON.stringify({ pairSecret, token: 'a1'.repeat(16), port: 9000 });
  for (const code of ['EBUSY', 'EPERM', 'EACCES', 'UNKNOWN', 'EIO', 'EMFILE', 'ENOENT']) {
    for (const name of ['config.json', 'config.json.tmp']) {
      const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
      writeFileSync(join(dir, name), good);
      let waits = 0, reads = 0;
      const read = (f: string): string => {
        if (!existsSync(f)) throw Object.assign(new Error('x'), { code: 'ENOENT' });
        reads++;
        throw Object.assign(new Error('x'), { code });
      };
      assert.throws(() => loadOrCreateConfig(dir, { read, sleep: () => { waits++; } }), (e: Error) =>
        e.message.includes(name) && e.message.includes(code) && /OneDrive/.test(e.message) && !/that program/.test(e.message));
      assert.ok(reads > 1 && waits >= reads - 1);
      assert.deepEqual(readdirSync(dir), [name], 'nothing renamed or written');
      assert.equal(readFileSync(join(dir, name), 'utf8'), good);
    }
  }
});

test('config: a read that works on a later try is used, and a file that shows up late is not missing', async () => {
  const { readFileSync, writeFileSync } = await import('node:fs');
  for (const code of ['EBUSY', 'UNKNOWN', 'ENOENT']) {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ pairSecret, token: 'b2'.repeat(16), port: 9000 }));
    let n = 0;
    const read = (f: string) => { if (++n < 3) throw Object.assign(new Error('x'), { code }); return readFileSync(f, 'utf8'); };
    assert.equal(loadOrCreateConfig(dir, { read, sleep: () => {} }).token, 'b2'.repeat(16), code);
  }
});

test('config: at sign-in the retries last 10 to 15 s, else about 1 s', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  writeFileSync(join(dir, 'config.json'), '{}');
  const busy = (): string => { throw Object.assign(new Error('x'), { code: 'EBUSY' }); };
  const waited = (patient: boolean) => {
    let ms = 0;
    assert.throws(() => loadOrCreateConfig(dir, { read: busy, sleep: (n) => { ms += n; }, patient }));
    return ms;
  };
  assert.ok(waited(true) >= 10_000 && waited(true) <= 15_000);
  assert.ok(waited(false) <= 2000);
});

test('config: a good token with a bad or missing port keeps the token and uses 8787', async () => {
  const { readdirSync, writeFileSync } = await import('node:fs');
  for (const port of ['"8787"', 'null', '-1', '70000', '8.5', undefined]) {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'config.json'), `{"pairSecret":"${pairSecret}","token":"${'c3'.repeat(16)}"${port === undefined ? '' : `,"port":${port}`}}`);
    const c = loadOrCreateConfig(dir);
    assert.deepEqual([c.token, c.port], ['c3'.repeat(16), 8787], String(port));
    assert.deepEqual(readdirSync(dir), ['config.json']);
  }
});

test('config: a 0.11 file keeps pairing, alerts and browser; new fields fall back when damaged', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  const old = { pairSecret, token: 'd'.repeat(32), port: 9000, browser: 'edge', alerts: { hot: { on: false, limit: 80 }, low: { on: true, limit: 30 }, charged: { on: true, limit: 80 }, power: { on: true }, hidden: { on: true } }, windowHintShown: true };
  writeFileSync(join(dir, 'config.json'), JSON.stringify(old));
  assert.deepEqual(plain(loadOrCreateConfig(dir)), plain(old));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...old, receivedDir: 'relative', look: { theme: 'x', mode: 'dark' }, widget: { on: 'yes' }, recentCopies: 1 }));
  assert.deepEqual(plain(loadOrCreateConfig(dir)), { ...plain(old), look: { theme: 'mint', mode: 'dark', photo: null } });
  const good = { receivedDir: '/tmp/x', look: { theme: 'ice', mode: 'light', photo: 3 }, widget: { on: true, x: -5, y: 10 }, recentCopies: true };
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...old, ...good }));
  assert.deepEqual(plain(loadOrCreateConfig(dir)), { ...plain(old), ...good });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...old, widget: { on: false, x: 'a', y: 2 } }));
  assert.deepEqual(loadOrCreateConfig(dir).widget, { on: false });
});

test('updating from a version without encryption changes the old token too: it used to travel unprotected', () => {
  const d = mkdtempSync(join(tmpdir(), 'dashy-cfg-'));
  writeFileSync(join(d, 'config.json'), JSON.stringify({ token: 'sent-in-the-open', port: 8787 }));
  const c = loadOrCreateConfig(d);
  assert.notEqual(c.token, 'sent-in-the-open');
  assert.match(c.token, /^[0-9a-f]{32}$/);
  assert.equal(loadOrCreateConfig(d).token, c.token);
});
