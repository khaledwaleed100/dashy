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
import { INPUT_PS1 } from './inputScript.ts';
import { windowsInputSink } from './windowsInput.ts';
import type { InputSink } from './input.ts';
import { siProcesses } from './si.ts';
import { createNetRate, type NetRate } from './net.ts';
import type { TaskSource } from './tasks.ts';
import type { MixerSource } from './mixer.ts';
import type { MixerApp, PowerMode } from './protocol.ts';
import type { PowerSource } from './power.ts';
import type { CopySource, Peek } from './recentCopies.ts';
import { windowsTaskSource } from './windowsTasks.ts';
import { POWERSHELL, psCommand, psFile } from './powershell.ts';

// Where clipboard pictures live; the helper uses the same folder (%TEMP%\dashy-clips).
export const CLIP_DIR = join(tmpdir(), 'dashy-clips');

// One PowerShell helper serves both the remote controls and the now-playing reader.
export function createWindowsWorker() {
  const file = join(tmpdir(), 'laptop-dashboard-worker.ps1');
  writeFileSync(file, '\uFEFF' + WORKER_PS1, 'utf8'); // BOM so Windows PowerShell reads it as UTF-8
  return createWorker(POWERSHELL, psFile(file, true));
}

// The input helper is a second, separate process with its own script, so a mistake there can never break the shared helper above.
export function createInputWorker() {
  const file = join(tmpdir(), 'laptop-dashboard-input.ps1');
  writeFileSync(file, '\uFEFF' + INPUT_PS1, 'utf8');
  return createWorker(POWERSHELL, psFile(file));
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

// A picture goes through a file, gone again at once: the helper can't take one that long in a line.
export async function putCopy(w: Pick<Worker, 'call'>, c: Parameters<CopySource['put']>[0]): Promise<void> {
  if (c.kind === 'text') { await w.call('clipSetText', undefined, { text: c.text }); return; }
  const file = join(CLIP_DIR, `${randomUUID()}.png`);
  try {
    await mkdir(CLIP_DIR, { recursive: true });
    await writeFile(file, c.png);
    await w.call('clipSetImageFile', undefined, { file }, 10_000);
  } finally { await rm(file, { force: true }).catch(() => {}); }
}

// PowerShell turns a one-item list into a bare object and an empty one into nothing. null means the audio API failed
// (could not start, or every session errored) and stays null so the phone hides the card; no sound playing is an empty list.
export function normaliseMixer(r: unknown): MixerApp[] | null {
  if (r === null || r === undefined) return null;
  if (Array.isArray(r)) return r as MixerApp[];
  return typeof r === 'object' ? [r as MixerApp] : [];
}

// Only a real `true` counts as "some session took the level"; only a real boolean is a new mute state (null = none changed).
export const mixerSetResult = (r: unknown): boolean => r === true;
export const mixerMuteResult = (r: unknown): boolean | null => (typeof r === 'boolean' ? r : null);

// What the helper saw on the clipboard; anything unexpected is nothing.
export function parsePeek(r: unknown): Peek {
  const { kind, text, png, preview } = (r ?? {}) as Record<string, unknown>;
  if (kind === 'text' && typeof text === 'string') return { kind, text };
  if (kind === 'image' && typeof png === 'string' && typeof preview === 'string') return { kind, png: Buffer.from(png, 'base64'), preview };
  return { kind: 'none' };
}

const MODES: readonly string[] = ['efficiency', 'balanced', 'performance'];
const asMode = (m: unknown): PowerMode | null => (typeof m === 'string' && MODES.includes(m) ? (m as PowerMode) : null);
// The helper answers awake, awakeGet and powerModeSet with { holding, screen, mode }.
// Missing or null answers become "not holding, mode unknown", never an error.
export function composePowerState(r: { holding?: unknown; screen?: unknown; mode?: unknown } | null | undefined): { holding: boolean; screen: boolean; mode: PowerMode | null } {
  const holding = r?.holding === true;
  return { holding, screen: holding && r?.screen === true, mode: asMode(r?.mode) };
}

// ownVideo: the titles Media leaves out (see ownVideo.ts).
export function windowsBackend(ownVideo: () => Promise<string[]> = async () => []): { controls: Controls; media: MediaSource; clipboard: ClipSource; tasks: TaskSource; mixer: MixerSource; power: PowerSource; input: InputSink; copies: CopySource; sample: () => Promise<unknown>; net: () => Promise<NetRate> } {
  const w = createWindowsWorker();
  return {
    input: windowsInputSink({ spawn: createInputWorker, owesRelease: true }), // starts only when the first input arrives
    // Reading is systeminformation (no helper work); ending is process.kill; only bringing to front uses the helper.
    tasks: windowsTaskSource({
      processes: async () => (await siProcesses()).list,
      focus: async (pids) => (await w.call('focus', undefined, { pids })) === true,
    }),
    power: {
      state: async () => composePowerState(await w.call('awakeGet')), // one helper call carries holding, screen and mode
      hold: async (on, screen) => {
        const got = composePowerState(await w.call('awake', undefined, { on, screen }));
        if (got.holding !== on) throw new Error("Couldn't change Keep awake.");
      },
      setMode: async (mode) => composePowerState(await w.call('powerModeSet', undefined, { mode })).mode, // null = Windows refused
    },
    mixer: {
      list: async () => normaliseMixer(await w.call('mixerList')),
      set: async (app, level) => mixerSetResult(await w.call('mixerSet', level, { app })),
      mute: async (app) => mixerMuteResult(await w.call('mixerMute', undefined, { app })),
    },
    controls: {
      get: () => w.call('get'),
      setVolume: (l) => w.call('volume', l).then(() => {}),
      toggleMute: () => w.call('mute'),
      setBrightness: (l) => w.call('brightness', l).then(() => {}),
      media: (k) => w.call(k).then(() => {}),
      discord: async (kind) => { if ((await w.call('discord', undefined, { kind })) !== true) throw new Error("Discord isn't open on your laptop."); },
      gpuReset: () => w.call('gpuReset').then(() => {}),
      lock: () => w.call('lock').then(() => {}),
      pickSource: (app) => w.call('pick', undefined, { app }).then(() => {}),
      sleep: () => w.call('sleep').then(() => {}),
      shutdown: () => w.call('shutdown').then(() => {}),
      cancelShutdown: () => w.call('cancelShutdown').then(() => {}),
      boost: () =>
        new Promise((resolve, reject) =>
          execFile(POWERSHELL, psCommand(boostScript(process.pid)), { timeout: 30_000, windowsHide: true }, (err, out) => {
            if (err && !out) return reject(new Error('Boost took too long or could not start.'));
            try { resolve(parseBoost(out)); } catch (e) { reject(e); }
          })),
    },
    net: createNetRate(() => w.call('net')),
    // Running programs for the no-window check: the same helper, one call a minute.
    sample: () => w.call('procs', undefined, undefined, 15_000),
    // Recent copies: looked at in memory, a picture crosses the pipe as base64.
    copies: {
      seq: async () => Number(await w.call('clipSeq')),
      peek: async () => parsePeek(await w.call('clipPeek', undefined, undefined, 10_000)),
      put: (c) => putCopy(w, c),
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
        const r = await w.call('now', undefined, { hide: await ownVideo() });
        // PowerShell turns a one-item list into a bare object
        const sessions = r ? (Array.isArray(r.sessions) ? r.sessions : r.sessions ? [r.sessions] : []) : [];
        return r ? { ...r, sessions, key: `${r.artist}|${r.title}|${r.album}` } : null;
      },
      art: async () => (await w.call('art')) ?? null,
    },
  };
}
