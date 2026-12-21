import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClipSource } from './clipboard.ts';
import type { Controls } from './controls.ts';
import type { MediaSource } from './mediaHub.ts';
import type { NowPlaying } from './protocol.ts';
import { execFile } from 'node:child_process';
import { boostScript, parseBoost } from './boost.ts';
import { createWorker } from './worker.ts';
import { WORKER_PS1 } from './winScript.ts';

// One PowerShell helper serves both the remote controls and the now-playing reader.
export function createWindowsWorker() {
  const file = join(tmpdir(), 'laptop-dashboard-worker.ps1');
  writeFileSync(file, '\uFEFF' + WORKER_PS1, 'utf8'); // BOM so Windows PowerShell reads it as UTF-8
  return createWorker('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file]);
}

export function windowsBackend(): { controls: Controls; media: MediaSource; clipboard: ClipSource } {
  const w = createWindowsWorker();
  return {
    controls: {
      get: () => w.call('get'),
      setVolume: (l) => w.call('volume', l).then(() => {}),
      toggleMute: () => w.call('mute'),
      setBrightness: (l) => w.call('brightness', l).then(() => {}),
      media: (k) => w.call(k).then(() => {}),
      gpuReset: () => w.call('gpuReset').then(() => {}),
      lock: () => w.call('lock').then(() => {}),
      pickSource: (app) => w.call('pick', undefined, { app }).then(() => {}),
      sleep: () => w.call('sleep').then(() => {}),
      shutdown: () => w.call('shutdown').then(() => {}),
      cancelShutdown: () => w.call('cancelShutdown').then(() => {}),
      boost: () =>
        new Promise((resolve, reject) =>
          execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', boostScript(process.pid)], { timeout: 30_000, windowsHide: true }, (err, out) => {
            if (err && !out) return reject(new Error('Boost took too long or could not start.'));
            try { resolve(parseBoost(out)); } catch (e) { reject(e); }
          })),
    },
    // Interim adapter: text works as before; pictures as temp files arrive with the helper's file support (next task).
    clipboard: {
      seq: async () => Number(await w.call('clipSeq')),
      read: async () => {
        const c = (await w.call('clipGet')) ?? null;
        if (c?.kind === 'image') throw new Error('Not available yet.');
        return c;
      },
      writeText: async (text) => { await w.call('clipSetText', undefined, { text }); },
      writeImage: async () => { throw new Error('Not available yet.'); },
      importImage: async () => { throw new Error('Not available yet.'); },
      jpegOf: async () => { throw new Error('Not available yet.'); },
    },
    media: {
      read: async (): Promise<NowPlaying | null> => {
        const r = await w.call('now');
        // PowerShell turns a one-item list into a bare object
        const sessions = r ? (Array.isArray(r.sessions) ? r.sessions : r.sessions ? [r.sessions] : []) : [];
        return r ? { ...r, sessions, key: `${r.artist}|${r.title}|${r.album}` } : null;
      },
      art: async () => (await w.call('art')) ?? null,
    },
  };
}
