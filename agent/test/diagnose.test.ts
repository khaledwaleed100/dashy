import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatDiagnostics, logTail, ARABIC_SAMPLE } from '../src/diagnose.ts';
import { createFakeMedia } from '../src/fakeMedia.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';

const base = { powershell: '5.1', os: 'Windows 11', outEnc: 'utf-8', inEnc: 'utf-8', mediaApi: true, sessions: [{ app: 'AnghamiLtd.Anghami_abc!App', status: 'Playing', title: 'أغنية', artist: 'فنان', album: '' }] };

test('diagnostics report: Arabic survives the round trip -> PASS and lists the media apps', () => {
  const t = formatDiagnostics({ ...base, echo: ARABIC_SAMPLE }, { boostMs: 1200, boostFreed: 2147483648 });
  assert.match(t, /Arabic round trip: PASS/);
  assert.match(t, /AnghamiLtd\.Anghami/);
  assert.match(t, /أغنية/);
  assert.match(t, /Boost: 1200 ms, freed 2\.0 GB/);
});

test('diagnostics report: damaged Arabic -> FAIL and shows what came back; no media apps is stated plainly', () => {
  const t = formatDiagnostics({ ...base, echo: '??????', sessions: [] }, null);
  assert.match(t, /Arabic round trip: FAIL/);
  assert.match(t, /\?\?\?\?\?\?/);
  assert.match(t, /No media players are reporting/);
});

test('fake player: several sources; a picked source is reported, empty pick means automatic (first playing)', async () => {
  const { source, control, pick } = createFakeMedia();
  assert.deepEqual((await source.read())?.sessions?.map((s) => s.app), ['Anghami', 'chrome.exe']);
  assert.equal((await source.read())?.app, 'Anghami');
  pick('chrome.exe');
  assert.equal((await source.read())?.app, 'chrome.exe');
  pick('');
  assert.equal((await source.read())?.app, 'Anghami');
  void control;
});

test('dispatcher: media.pick passes the app name on and rejects anything that is not a short string', async () => {
  const picked: string[] = [];
  const d = createDispatcher({ ...fakeControls(), pickSource: async (a: string) => { picked.push(a); } } as any);
  await d('media.pick', { app: 'chrome.exe' });
  await d('media.pick', { app: '' });
  assert.deepEqual(picked, ['chrome.exe', '']);
  for (const bad of [undefined, 5 as any, 'x'.repeat(201)]) await assert.rejects(d('media.pick', { app: bad }), /source/);
});

test('diagnostics: shows the end of rabtix.log, or says there is none', () => {
  const d = mkdtempSync(join(tmpdir(), 'dashy-diag-'));
  assert.equal(logTail(d), 'No rabtix.log yet.');
  writeFileSync(join(d, 'rabtix.log'), 'a\nb\nc\n');
  assert.equal(logTail(d, 2), 'Last lines of rabtix.log:\nb\nc');
});
