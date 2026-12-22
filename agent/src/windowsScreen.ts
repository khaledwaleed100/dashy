// Windows side of Screen peek. Each call runs the capture script (screenScript.ts) in its OWN short-lived powershell.exe, never the
// shared helper, so a locked screen, a compile error or a hang costs one failed peek and nothing else. The request travels as one
// base64 line of JSON on stdin (never in the script text or the command line); the answer is one JSON line on stdout.
// One capture at a time: a second call while one runs is refused (the hub in screen.ts queues and shares instead).
// UNVERIFIED on real hardware: tested here with a fixture process standing in for powershell.exe.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { CaptureError, type ScreenInfo, type ScreenSource } from './screen.ts';
import { SCREEN_PS1 } from './screenScript.ts';

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export const CAPTURE_TIMEOUT_MS = 9000; // the agent's own limit for the phone is 10 s
export const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

const word = (v: unknown, dflt: string) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(v) ? v : dflt);
const lastLine = (text: string): string | undefined => text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

export function parseScreens(j: unknown): ScreenInfo[] {
  const raw = (j as { screens?: unknown } | null)?.screens;
  const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []; // PowerShell sends one screen as a bare object
  const out: ScreenInfo[] = [];
  for (const x of items) {
    if (!x || typeof x !== 'object') continue;
    const { id, name, w, h, primary } = x as Record<string, unknown>;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || !posInt(w) || !posInt(h)) continue;
    out.push({ id, name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : `Screen ${id + 1}`, w, h, primary: primary === true });
  }
  return out;
}

export function windowsScreenSource(o: { spawn?: SpawnFn; timeoutMs?: number; maxBytes?: number } = {}): ScreenSource {
  const { spawn = nodeSpawn as SpawnFn, timeoutMs = CAPTURE_TIMEOUT_MS, maxBytes = MAX_OUTPUT_BYTES } = o;
  let busy = false;

  // Resolves with the parsed line when the process exits 0 and says ok; every other outcome is one plain Error (text is for the log only).
  const run = (request: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (busy) return Promise.reject(new CaptureError('busy'));
    busy = true;
    return new Promise((resolve, reject) => {
      let child: ChildProcess | undefined;
      let settled = false, size = 0;
      const chunks: Buffer[] = [];
      const kill = () => { try { child?.stdout?.destroy(); child?.kill('SIGKILL'); } catch { /* already gone */ } };
      const finish = (err: CaptureError | null, value?: Record<string, unknown>) => {
        if (settled) return;
        settled = true; busy = false; clearTimeout(timer);
        if (err) { kill(); reject(err); } else resolve(value!);
      };
      const timer = setTimeout(() => finish(new CaptureError('timeout')), timeoutMs);
      try {
        child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCREEN_PS1],
          { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      } catch { return finish(new CaptureError('spawn')); }
      child.on('error', () => finish(new CaptureError('spawn')));
      child.stdin?.on('error', () => {});
      child.stdin?.end(Buffer.from(JSON.stringify(request), 'utf8').toString('base64') + '\n');
      child.stdout?.on('data', (d: Buffer) => {
        if (settled) return;
        size += d.length;
        if (size > maxBytes) return finish(new CaptureError('toolarge'));
        chunks.push(d);
      });
      child.on('close', (code) => {
        if (settled) return;
        let j: Record<string, unknown> | null = null;
        try {
          const line = lastLine(Buffer.concat(chunks).toString('utf8'));
          const v = line ? JSON.parse(line) : null;
          j = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
        } catch { j = null; }
        if (code !== 0) return finish(j && j.ok === false && typeof j.stage === 'string' ? new CaptureError(word(j.stage, 'unknown'), word(j.type, '-')) : new CaptureError(`exit-${code}`));
        if (!j) return finish(new CaptureError('garbage'));
        if (j.ok !== true) return finish(new CaptureError(word(j.stage, 'failed'), word(j.type, '-')));
        finish(null, j);
      });
    });
  };

  return {
    async list() {
      const screens = parseScreens(await run({ op: 'list' }));
      if (!screens.length) throw new CaptureError('noscreens');
      return screens;
    },
    async peek({ screenId, maxSide, quality }) {
      const j = await run({ op: 'peek', screenId, maxSide, quality });
      const { jpeg, w, h } = j as { jpeg?: unknown; w?: unknown; h?: unknown };
      if (typeof jpeg !== 'string' || !jpeg.startsWith(JPEG_PREFIX) || !posInt(w) || !posInt(h)) throw new CaptureError('badresult');
      return { jpeg, w, h };
    },
  };
}
