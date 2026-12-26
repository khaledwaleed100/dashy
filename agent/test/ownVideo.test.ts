import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOwnVideo } from '../src/ownVideo.ts';
import { WORKER_PS1 } from '../src/winScript.ts';

test('remembers the last titles for a moment, so a track change does not flicker, then forgets them', async () => {
  let at = 0, title: string | null = 'One';
  const own = createOwnVideo(async () => (title === null ? null : { title }), { now: () => at, keepMs: 10_000 });
  assert.deepEqual(await own(), ['One']);
  at = 1000; title = 'Two';
  assert.deepEqual(await own(), ['One', 'Two']);
  at = 10_500;
  assert.deepEqual(await own(), ['Two', 'One'].slice(0, 1));
  at = 30_000; title = null;
  assert.deepEqual(await own(), []);
});

test('an unknown title hides nothing: errors, a slow answer, a page still loading', async () => {
  for (const state of [async () => { throw new Error('x'); }, () => new Promise<null>(() => {}), async () => ({ title: 'YouTube' }), async () => ({ title: '' })])
    assert.deepEqual(await createOwnVideo(state, { timeoutMs: 20 })(), []);
});

test('worker script leaves Rabtix\'s video out of Media and keeps media keys away from it', () => {
  assert.match(WORKER_PS1, /function Test-Own/);
  assert.match(WORKER_PS1, /chrome\|edge\|brave\|opera\|vivaldi/);
  for (const m of ['TryTogglePlayPauseAsync', 'TrySkipNextAsync', 'TrySkipPreviousAsync']) assert.ok(WORKER_PS1.includes(m), m);
});

test('worker script presses only F13 and F14 for Discord, and only when it is running', () => {
  assert.match(WORKER_PS1, /'mute' \{ 0x7C \} 'deafen' \{ 0x7D \} default \{ throw/);
  assert.match(WORKER_PS1, /Get-Process -Name Discord, DiscordPTB, DiscordCanary/);
});
