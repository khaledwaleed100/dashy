// systeminformation, kept small. On Windows it starts FOUR powershell.exe for its first question and keeps them until
// Rabtix stops. Rabtix asks it only for the process list (and the battery, until powerWatch.ts has said), so one is
// enough, and that one ends after a minute without a question.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import si from 'systeminformation';

const IDLE_MS = 60_000;
type Pool = { size: number; stop(): Promise<void> };

/** The library's own pool. It is not in the package's exports, hence the path; null if an update moves it (then it is just four again). */
export function siPool(): Pool | null {
  try {
    const require = createRequire(import.meta.url);
    const { ps } = require(join(dirname(require.resolve('systeminformation')), 'common', 'windows.js')) as { ps?: Partial<Pool> };
    return typeof ps?.size === 'number' && typeof ps.stop === 'function' ? (ps as Pool) : null;
  } catch { return null; }
}

export function oneShell(pool: Pool | null, setTimer: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms).unref(), clearTimer: (h: unknown) => void = (h) => clearTimeout(h as NodeJS.Timeout)) {
  if (pool) pool.size = 1;
  let busy = 0, timer: unknown;
  return async <T>(ask: () => Promise<T>): Promise<T> => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    busy++;
    try { return await ask(); } finally {
      if (--busy === 0 && pool) timer = setTimer(() => { timer = undefined; pool.stop().catch(() => {}); }, IDLE_MS);
    }
  };
}

const ask = oneShell(process.platform === 'win32' ? siPool() : null);
export const siProcesses = () => ask(() => si.processes());
export const siBattery = () => ask(() => si.battery());
export const siLoad = () => si.currentLoad(); // no PowerShell in this one
