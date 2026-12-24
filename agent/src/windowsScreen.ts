// Windows side of the screen pictures. The capture script (screenScript.ts) runs in its OWN powershell.exe, never the
// shared helper, so a locked screen, a compile error or a hang costs one failed picture and nothing else. It is started
// by the first request, kept for the next ones (starting PowerShell takes about a second) and closed after 20 s without
// any. A request is one base64 line of JSON on stdin (never in the script text or the command line); the answer is one
// JSON line on stdout. One capture at a time: a second call while one runs is refused (the hub in screen.ts queues).
// UNVERIFIED on real hardware: tested here with a fixture process standing in for powershell.exe.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { CaptureError, JPEG_PREFIX, posInt, word, type ScreenInfo, type ScreenSource } from './screen.ts';
import { SCREEN_PS1 } from './screenScript.ts';

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export const CAPTURE_TIMEOUT_MS = 9000; // the agent's own limit for the phone is 10 s
export const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const IDLE_MS = 20_000;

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

const parseLine = (line: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(line.replace(/^\uFEFF/, ''));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; } // a warning, not an answer
};

export function windowsScreenSource(o: { spawn?: SpawnFn; timeoutMs?: number; maxBytes?: number; idleMs?: number } = {}): ScreenSource {
  const { spawn = nodeSpawn as SpawnFn, timeoutMs = CAPTURE_TIMEOUT_MS, maxBytes = MAX_OUTPUT_BYTES, idleMs = IDLE_MS } = o;
  let child: ChildProcess | undefined;
  let answer: ((e: CaptureError | null, value?: Record<string, unknown>) => void) | null = null; // the one request on its way
  let chunks: Buffer[] = [], size = 0, idle: NodeJS.Timeout | undefined;

  const kill = () => {
    const c = child;
    child = undefined; chunks = []; size = 0;
    try { c?.stdout?.destroy(); c?.kill('SIGKILL'); } catch { /* already gone */ }
  };
  const start = (): ChildProcess => {
    const c = child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCREEN_PS1],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    chunks = []; size = 0;
    const gone = (stage: string) => {
      if (child !== c) return;
      child = undefined;
      answer?.(new CaptureError(stage));
    };
    c.on('error', () => gone('spawn'));
    c.on('close', (code) => gone(`exit-${code}`));
    c.stdin?.on('error', () => {});
    c.stdout?.on('data', (d: Buffer) => {
      if (child !== c) return;
      chunks.push(d); size += d.length;
      if (size > maxBytes) return answer?.(new CaptureError('toolarge'));
      if (!d.includes(10)) return; // a picture comes in many pieces: joined once, at its end
      const lines = Buffer.concat(chunks).toString('utf8').split('\n'), rest = lines.pop()!;
      chunks = rest ? [Buffer.from(rest, 'utf8')] : []; size = rest.length;
      for (const j of lines.map(parseLine)) {
        if (!j) continue;
        if (j.ok === true) answer?.(null, j);
        else answer?.(new CaptureError(word(j.stage, 'unknown'), word(j.type, '-')));
      }
    });
    return c;
  };

  const run = (request: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (answer) return Promise.reject(new CaptureError('busy'));
    clearTimeout(idle);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => answer?.(new CaptureError('timeout')), timeoutMs);
      answer = (e, value) => {
        answer = null;
        clearTimeout(timer);
        if (e && (e.stage === 'timeout' || e.stage === 'toolarge')) kill(); // what it is still busy with must not answer the next one
        idle = setTimeout(kill, idleMs);
        idle.unref();
        if (e) reject(e); else resolve(value!);
      };
      try { (child ?? start()).stdin?.write(Buffer.from(JSON.stringify(request), 'utf8').toString('base64') + '\n'); }
      catch { child = undefined; answer(new CaptureError('spawn')); }
    });
  };

  return {
    async list() {
      const screens = parseScreens(await run({ op: 'list' }));
      if (!screens.length) throw new CaptureError('noscreens');
      return screens;
    },
    async peek(a) {
      const { jpeg, w, h, px, py } = await run({ op: 'peek', ...a });
      if (typeof jpeg !== 'string' || !jpeg.startsWith(JPEG_PREFIX) || !posInt(w) || !posInt(h)) throw new CaptureError('badresult');
      return { jpeg, w, h, ...(typeof px === 'number' && typeof py === 'number' ? { pointer: { x: px, y: py } } : {}) };
    },
  };
}
