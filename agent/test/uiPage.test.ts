import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
