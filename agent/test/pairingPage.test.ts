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
