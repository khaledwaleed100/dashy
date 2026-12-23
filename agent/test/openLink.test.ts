import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinkOpener, OPEN_PS1 } from '../src/openLink.ts';
import type { RunPs } from '../src/windowsApps.ts';

test('open link: the address goes on stdin, normalised', async () => {
  const calls: { script: string; input: string }[] = [];
  const open = createLinkOpener({ run: async (script, _ms, input) => { calls.push({ script, input: input! }); return '{"ok":true}\r\n'; } });
  await open('HTTPS://Example.com/a b?x=1&y="; calc');
  assert.equal(calls[0].script, OPEN_PS1);
  assert.equal(Buffer.from(calls[0].input.trim(), 'base64').toString(), 'https://example.com/a%20b?x=1&y=%22;%20calc');
  assert.ok(OPEN_PS1.includes('System.Diagnostics.ProcessStartInfo') && OPEN_PS1.includes('UseShellExecute = $true'));
});

test('open link: anything that is not a plain web link starts nothing', async () => {
  let started = 0;
  const run: RunPs = async () => { started++; return '{"ok":true}'; };
  const open = createLinkOpener({ run });
  for (const bad of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ftp://a.b', 'C:\\x.exe', 'https://', 'https://u:p@example.com', 'https://u@example.com', '', 'https://a.example/' + 'x'.repeat(2000), 5 as unknown as string]) {
    await assert.rejects(open(bad), { message: "That isn't a web link." });
  }
  assert.equal(started, 0);
});

test('open link: a failure is one plain sentence', async () => {
  for (const run of [async () => '{"ok":false}', async () => { throw new Error('https://secret'); }] as RunPs[]) {
    await assert.rejects(createLinkOpener({ run })('https://example.com'), { message: "Windows couldn't open that link." });
  }
});
