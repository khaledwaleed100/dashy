import { writeFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClipSource } from './clipboard.ts';
import type { Controls } from './controls.ts';
import type { MediaSource } from './mediaHub.ts';
import type { NowPlaying } from './protocol.ts';
import { execFile } from 'node:child_process';
import { boostScript, parseBoost } from './boost.ts';
import { createWorker, type Worker } from './worker.ts';
import { WORKER_PS1 } from './winScript.ts';
import si from 'systeminformation';
import type { TaskSource } from './tasks.ts';
import type { MixerSource } from './mixer.ts';
import type { MixerApp, PowerMode } from './protocol.ts';
import type { PowerSource } from './power.ts';
import { windowsTaskSource } from './windowsTasks.ts';

// Where clipboard pictures live; the helper uses the same folder (%TEMP%\dashy-clips).
export const CLIP_DIR = join(tmpdir(), 'dashy-clips');

// One PowerShell helper serves both the remote controls and the now-playing reader.
export function createWindowsWorker() {
  const file = join(tmpdir(), 'laptop-dashboard-worker.ps1');
  writeFileSync(file, '\uFEFF' + WORKER_PS1, 'utf8'); // BOM so Windows PowerShell reads it as UTF-8
  return createWorker('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file]);
}

// A phone picture becomes a file in the temp folder plus a preview made by the helper.
// Whatever goes wrong inside (disk, .NET text with temp paths) reaches the phone as one plain sentence.
export async function importPicture(w: Pick<Worker, 'call'>, dataUrl: string): Promise<{ file: string; preview: string }> {
  const type = /^data:image\/(png|jpeg)[;,]/.exec(dataUrl)?.[1]; // Windows PowerShell can't decode WebP
  if (!type) throw new Error("That picture type isn't supported.");
  const file = join(CLIP_DIR, `${randomUUID()}.${type.replace('jpeg', 'jpg')}`);
  try {
    await mkdir(CLIP_DIR, { recursive: true });
    await writeFile(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    return { file, preview: await w.call('clipPreview', undefined, { file }) };
  } catch {
    await rm(file, { force: true }).catch(() => {});
    throw new Error("Couldn't read that picture.");
  }
}

// PowerShell turns a one-item list into a bare object and an empty one into nothing; null (API could not start) stays null.
export function normaliseMixer(r: unknown): MixerApp[] | null {
  if (r === null || r === undefined) return null;
  if (Array.isArray(r)) return r as MixerApp[];
  return typeof r === 'object' ? [r as MixerApp] : [];
}

const MODES: readonly string[] = ['efficiency', 'balanced', 'performance'];
const asMode = (m: unknown): PowerMode | null => (typeof m === 'string' && MODES.includes(m) ? (m as PowerMode) : null);
// Missing or null answers from the helper become "not holding, mode unknown", never an error.
export function composePowerState(awake: { holding?: unknown; screen?: unknown } | null | undefined, mode: unknown): { holding: boolean; screen: boolean; mode: PowerMode | null } {
  const holding = awake?.holding === true;
  return { holding, screen: holding && awake?.screen === true, mode: asMode(mode) };
}

export function windowsBackend(): { controls: Controls; media: MediaSource; clipboard: ClipSource; tasks: TaskSource; mixer: MixerSource; power: PowerSource } {
  const w = createWindowsWorker();
  return {
    // Reading is systeminformation (no helper work); ending is process.kill; only bringing to front uses the helper.
    tasks: windowsTaskSource({
      processes: async () => (await si.processes()).list,
      focus: async (pids) => (await w.call('focus', undefined, { pids })) === true,
    }),
    power: {
      state: async () => composePowerState(await w.call('awakeGet'), await w.call('powerMode')),
      hold: async (on, screen) => { await w.call('awake', undefined, { on, screen }); },
      setMode: async (mode) => asMode(await w.call('powerModeSet', undefined, { mode })),
    },
    mixer: {
      list: async () => normaliseMixer(await w.call('mixerList')),
      set: async (app, level) => (await w.call('mixerSet', level, { app })) === true,
      mute: async (app) => { const r = await w.call('mixerMute', undefined, { app }); return typeof r === 'boolean' ? r : null; },
    },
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
    // Pictures are files in the temp folder; only paths cross the helper's pipe.
    clipboard: {
      seq: async () => Number(await w.call('clipSeq')),
      read: async () => (await w.call('clipGet')) ?? null,
      writeText: async (text) => { await w.call('clipSetText', undefined, { text }); },
      writeImage: async (file) => { await w.call('clipSetImageFile', undefined, { file }); },
      importImage: (dataUrl) => importPicture(w, dataUrl),
      jpegOf: async (file) => w.call('clipJpeg', undefined, { file }),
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
