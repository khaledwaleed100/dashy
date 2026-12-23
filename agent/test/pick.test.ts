import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPicker, PICK_PS1 } from '../src/pick.ts';
import type { RunPs } from '../src/windowsApps.ts';

function harness(answer: string | Error) {
  const calls: { script: string; ms: number; input: string }[] = [];
  const run: RunPs = async (script, ms, input) => {
    calls.push({ script, ms, input: input ?? '' });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { picker: createPicker({ run }), calls, sent: () => JSON.parse(Buffer.from(calls[0].input.trim(), 'base64').toString('utf8')) };
}
const ok = (paths: unknown) => JSON.stringify({ ok: true, paths }) + '\r\n';

test('pick: several files with Arabic names, 10 minute limit, nothing of ours in the script', async () => {
  const h = harness(ok(['C:\\ملفات\\تقرير.pdf', 'D:\\b.txt']));
  assert.deepEqual(await h.picker.files(), ['C:\\ملفات\\تقرير.pdf', 'D:\\b.txt']);
  assert.equal(h.calls[0].script, PICK_PS1);
  assert.equal(h.calls[0].ms, 600_000);
  assert.deepEqual(h.sent(), { op: 'files', start: '' });
  assert.deepEqual(await harness(ok('C:\\one.txt')).picker.files(), ['C:\\one.txt']); // a bare string, as PowerShell may send one
});

test('pick: a cancelled dialog is nothing', async () => {
  assert.deepEqual(await harness(ok([])).picker.files(), []);
  assert.equal(await harness(ok([])).picker.folder('C:\\x'), null);
});

test('pick: a folder, its starting place on stdin, drive letters only', async () => {
  const h = harness(ok(['E:\\من الهاتف']));
  assert.equal(await h.picker.folder("C:\\a'; calc"), 'E:\\من الهاتف');
  assert.deepEqual(h.sent(), { op: 'folder', start: "C:\\a'; calc" });
  assert.ok(!h.calls[0].script.includes('calc'));
  for (const bad of ['\\\\server\\share', '::{20D04FE0}', 'Documents', '']) {
    await assert.rejects(harness(ok([bad])).picker.folder(''), { message: "Pick a folder on one of this laptop's drives." });
  }
});

test('pick: a second window while one is open is refused; failures say one plain sentence and free it', async () => {
  let release!: (v: string) => void;
  const picker = createPicker({ run: () => new Promise<string>((r) => { release = r; }) });
  const first = picker.files();
  await assert.rejects(picker.files(), { message: 'A file window is already open.' });
  await assert.rejects(picker.folder(''), { message: 'A file window is already open.' });
  release(ok([]));
  await first;
  const second = picker.files();
  release('{"ok":false}');
  await assert.rejects(second, { message: "Windows couldn't open the file window." });
  await assert.rejects(harness(new Error('C:\\secret')).picker.files(), { message: "Windows couldn't open the file window." });
});

test('pick script: dialogs owned by a hidden top-most form', () => {
  for (const s of ['OpenFileDialog', 'Multiselect = $true', 'DereferenceLinks = $true', 'FolderBrowserDialog', 'ShowNewFolderButton = $true', 'TopMost = $true', 'ShowDialog($owner)', '[Console]::OutputEncoding', 'FromBase64String']) assert.ok(PICK_PS1.includes(s), s);
});
