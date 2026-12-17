import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Controls } from './controls.ts';
import { createWorker } from './worker.ts';
import { WORKER_PS1 } from './winScript.ts';

export function windowsControls(): Controls {
  const file = join(tmpdir(), 'laptop-dashboard-worker.ps1');
  writeFileSync(file, '\uFEFF' + WORKER_PS1, 'utf8'); // BOM so Windows PowerShell reads it as UTF-8
  const w = createWorker('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file]);
  return {
    get: () => w.call('get'),
    setVolume: (l) => w.call('volume', l).then(() => {}),
    toggleMute: () => w.call('mute'),
    setBrightness: (l) => w.call('brightness', l).then(() => {}),
    media: (k) => w.call(k).then(() => {}),
    gpuReset: () => w.call('gpuReset').then(() => {}),
    lock: () => w.call('lock').then(() => {}),
    sleep: () => w.call('sleep').then(() => {}),
  };
}
