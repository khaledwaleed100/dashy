import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairingHtml, startPairingPage } from '../src/pairingPage.ts';

const payload = '{"url":"ws://192.168.1.23:8787","token":"abc123"}';

test('pairing page: shows a QR (svg) and the code, HTML-escaped', async () => {
  const html = await pairingHtml(payload);
  assert.match(html, /<svg/);
  assert.ok(html.includes('&quot;url&quot;'), 'code is escaped');
  assert.ok(!html.includes('{"url"'), 'raw quotes never appear unescaped');
  assert.match(html, /Pair your phone/);
});

test('pairing page server: serves the page on loopback only, 404 elsewhere, null if the port is taken', async () => {
  const a = await startPairingPage(payload, 0);
  assert.ok(a);
  const base = a!.url;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + 'nope')).status, 404);
  const port = Number(new URL(base).port);
  assert.equal(await startPairingPage(payload, port), null);
  await a!.close();
});

test('pairing page /status returns the phone count; the page polls it', async () => {
  const p = await startPairingPage(payload, 0, () => ({ phones: 2 }));
  assert.ok(p);
  const r = await fetch(new URL('status', p!.url));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type')!, /application\/json/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { phones: 2 });
  const html = await (await fetch(p!.url)).text();
  assert.ok(html.includes('/status'));
  assert.ok(html.includes('Waiting for your phone'));
  assert.ok(html.includes('Phone connected'));
  await p!.close();
});
