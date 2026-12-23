import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const read = (name: string) => readFileSync(new URL(`../src/ui/page/${name}`, import.meta.url), 'utf8');
const html = read('index.html'), css = read('app.css'), js = read('app.js');

test('window page: title, the four pages, and only its own files', () => {
  const { document } = parseHTML(html);
  assert.equal(document.querySelector('title')?.textContent, 'Dashy'); // the tray helper finds the window by it
  assert.deepEqual([...document.querySelectorAll('[data-page]')].map((b) => b.textContent), ['Overview', 'Phones', 'Files', 'Settings']);
  assert.deepEqual([...document.querySelectorAll('script')].map((s) => s.getAttribute('src')), ['app.js']); // the CSP allows no inline script
  assert.equal(document.querySelectorAll('style, [style]').length, 0);
  assert.doesNotMatch(css + js, /@import|url\(\s*['"]?https?:/);
});

test('window page: nothing from the laptop or phone is put in as markup', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test('window page: every element the script asks for is there', () => {
  const ids = new Set([...parseHTML(html).document.querySelectorAll('[id]')].map((e) => e.id));
  for (const [, id] of js.matchAll(/(?:\$|set)\('([a-z][a-z-]*)'[),]/g)) assert.ok(ids.has(id), `#${id}`);
});

test('window page: says which window it is, closes when told, says goodbye, opens on the page asked for', async () => {
  const { window, document } = parseHTML(html);
  const calls: { url: string; o: any }[] = [], listeners: Record<string, () => void> = {};
  let closed = false, answer: any = { closeWindow: true };
  (document as any).addEventListener = () => {};
  runInNewContext(js, {
    document, location: { hash: '#k=abc123/phones', pathname: '/' }, history: { replaceState: () => {} },
    sessionStorage: { d: {} as any, setItem(k: string, v: string) { this.d[k] = v; }, getItem(k: string) { return this.d[k] ?? null; } },
    window: { close: () => { closed = true; } }, addEventListener: (n: string, f: () => void) => { listeners[n] = f; },
    fetch: async (url: string, o: any) => { calls.push({ url, o }); return { status: 200, ok: true, json: async () => answer }; },
    setTimeout: () => 0, clearTimeout: () => {}, AbortSignal, crypto, navigator: {},
  });
  await new Promise((r) => setImmediate(r));
  const id = calls[0].o.headers['X-Dashy-Window'];
  assert.match(id, /^[\w-]{8,}$/);
  assert.equal(calls[0].o.headers['X-Dashy-Key'], 'abc123');
  assert.ok(closed);
  assert.match(document.getElementById('message')!.textContent!, /close this window/);
  listeners.pagehide();
  const bye = calls.at(-1)!;
  assert.equal(bye.url, '/api/bye');
  assert.equal(bye.o.keepalive, true);
  assert.deepEqual(JSON.parse(bye.o.body), { id });
  void window;
});
