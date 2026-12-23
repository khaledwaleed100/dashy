import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWebLink } from '../src/links.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';

test('only web links', () => {
  const good: [string, string][] = [['https://example.com', 'https://example.com/'], ['HTTP://Example.COM/a b?q=1#x', 'http://example.com/a%20b?q=1#x'], ['  https://a.io/x  ', 'https://a.io/x'], ['https://bücher.de/', 'https://xn--bcher-kva.de/'], ['http://192.168.1.2:8080/', 'http://192.168.1.2:8080/']];
  for (const [raw, out] of good) assert.equal(parseWebLink(raw), out, raw);
  const bad: unknown[] = ['javascript:alert(1)', 'file:///c:/x', 'ms-settings:privacy', 'data:text/html,x', 'ftp://a.com', 'https://u:p@a.com', 'https://u@a.com', 'https://', 'http://a b.com', 'example.com', '', 'https://a.com/' + 'x'.repeat(2000 - 13), 5, null, undefined, {}];
  for (const raw of bad) assert.equal(parseWebLink(raw), null, String(raw).slice(0, 40));
  assert.ok(parseWebLink('https://a.com/' + 'x'.repeat(2000 - 14)));
});

test('link.open opens the normalised address only, at most 5 in 10 s', async () => {
  const opened: string[] = [];
  let t = 0;
  const d = createDispatcher(fakeControls(), { openLink: async (u) => { opened.push(u); }, now: () => t });
  assert.deepEqual(await d('link.open', { url: ' HTTPS://Example.com/a b ' }), { host: 'example.com' });
  assert.deepEqual(opened, ['https://example.com/a%20b']);
  await assert.rejects(d('link.open', { url: 'file:///x' }), /That isn't a web link\./);
  for (let i = 0; i < 4; i++) await d('link.open', { url: 'https://a.com' });
  await assert.rejects(d('link.open', { url: 'https://a.com' }), /Too many links at once\. Wait a moment\./);
  t += 10_000;
  await d('link.open', { url: 'https://a.com' });
  assert.equal(opened.length, 6);
});
