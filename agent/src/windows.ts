import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClipSource } from './clipboard.ts';
import type { Controls } from './controls.ts';
import type { MediaSource } from './mediaHub.ts';
import type { NowPlaying } from './protocol.ts';
import { createWorker } from './worker.ts';
import { WORKER_PS1 } from './winScript.ts';

// One PowerShell helper serves both the remote controls and the now-playing reader.
export function windowsBackend(): { controls: Controls; media: MediaSource; clipboard: ClipSource } {
  const file = join(tmpdir(), 'laptop-dashboard-worker.ps1');
  writeFileSync(file, '\uFEFF' + WORKER_PS1, 'utf8'); // BOM so Windows PowerShell reads it as UTF-8
  const w = createWorker('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file]);
  return {
    controls: {
      get: () => w.call('get'),
      setVolume: (l) => w.call('volume', l).then(() => {}),
      toggleMute: () => w.call('mute'),
      setBrightness: (l) => w.call('brightness', l).then(() => {}),
      media: (k) => w.call(k).then(() => {}),
      gpuReset: () => w.call('gpuReset').then(() => {}),
      lock: () => w.call('lock').then(() => {}),
      sleep: () => w.call('sleep').then(() => {}),
      shutdown: () => w.call('shutdown').then(() => {}),
      cancelShutdown: () => w.call('cancelShutdown').then(() => {}),
      boost: async () => ({ freed: Number((await w.call('boost')).freed) || 0 }),
    },
    clipboard: {
      seq: async () => Number(await w.call('clipSeq')),
      read: async () => (await w.call('clipGet')) ?? null,
      write: async (c) => { await (c.kind === 'text' ? w.call('clipSetText', undefined, { text: c.text }) : w.call('clipSetImage', undefined, { image: c.image })); },
    },
    media: {
      read: async (): Promise<NowPlaying | null> => {
        const r = await w.call('now');
        return r ? { ...r, key: `${r.artist}|${r.title}|${r.album}` } : null;
      },
      art: async () => (await w.call('art')) ?? null,
    },
  };
}
