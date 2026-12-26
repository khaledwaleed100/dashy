import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installLog, redact } from '../src/log.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'dashy-log-'));
const quiet = () => { const seen: string[] = []; const c = (...a: unknown[]) => void seen.push(a.join(' ')); return { seen, console: { log: c, warn: c, error: c } }; };
const token = 'a1b2c3d4e5f60718';
const payload = JSON.stringify({ url: 'ws://192.168.1.23:8787', token });

test('log: console.log, warn and error also go to rabtix.log, without the token, the code or addresses', () => {
  const d = dir(), q = quiet();
  installLog(d, { secrets: () => [token, payload], console: q.console });
  q.console.log('code:', payload);
  q.console.warn(`token ${token} at 10.0.0.7:8787 and 172.16.254.1`);
  q.console.error('boom', new Error(`no route to 192.168.1.23 (${token})`));
  const text = readFileSync(join(d, 'rabtix.log'), 'utf8');
  assert.equal(q.seen.length, 3, 'still printed');
  for (const bad of [token, payload, '192.168', '10.0.0.7', '172.16']) assert.ok(!text.includes(bad), bad);
  assert.match(text, /code:/);
  assert.match(text, /boom/);
  assert.equal(redact('v0.12.0 took 1.5 s', ['', 'x']), 'v0.12.0 took 1.5 s', 'empty or tiny secrets and versions are left alone');
});

test('log: at most 1 MB, plus one older file', () => {
  const d = dir(), q = quiet();
  installLog(d, { secrets: () => [], console: q.console });
  const line = 'x'.repeat(100_000);
  for (let i = 0; i < 35; i++) q.console.log(i, line);
  for (const f of ['rabtix.log', 'rabtix.old.log']) assert.ok(statSync(join(d, f)).size <= 1024 * 1024, f);
  assert.match(readFileSync(join(d, 'rabtix.log'), 'utf8'), / 34 x/);
  q.console.log('é'.repeat(3_000_000));
  assert.ok(statSync(join(d, 'rabtix.log')).size <= 1024 * 1024, 'one huge line');
});

test('log: a failed write never throws', () => {
  const q = quiet();
  const log = installLog(join(dir(), 'missing', 'deeper'), { secrets: () => { throw new Error('no'); }, console: q.console });
  q.console.log('hello');
  log.fatal('gone');
  assert.equal(q.seen.length, 2);
  const d = dir();
  mkdirSync(join(d, 'rabtix.log'));
  installLog(d, { secrets: () => [], console: q.console });
  q.console.log('still fine');
});

test('log: a fatal reason is printed and left, redacted, in last-error.txt for Rabtix.exe', () => {
  const d = dir(), q = quiet();
  const log = installLog(d, { secrets: () => [token], console: q.console });
  assert.ok(!existsSync(join(d, 'last-error.txt')));
  log.fatal(`cannot listen on 192.168.1.23 with ${token}`);
  const text = readFileSync(join(d, 'last-error.txt'), 'utf8');
  assert.ok(text.startsWith('cannot listen on ') && !text.includes(token) && !text.includes('192.168'), text);
  assert.match(readFileSync(join(d, 'rabtix.log'), 'utf8'), /cannot listen/);
});
