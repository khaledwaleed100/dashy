// alerts-state.json: what the alert engine remembers over a restart. Written whole to a temporary name,
// flushed to disk, then renamed. Anything wrong with the file means a fresh start.
import { readFileSync, statSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { stamp } from './log.ts';

const MAX_BYTES = 64 * 1024; // 20 short alerts are a few KB
const RETRY = [5_000, 30_000, 300_000]; // after a failed write; the last one repeats

export function fileAlertStore(path: string, setTimer: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms).unref(), maxBytes = MAX_BYTES) {
  const tmp = `${path}.tmp`;
  let next: string | null = null, chain = Promise.resolve(), complained = false;
  let failed = 0, waiting = false; // waiting: a retry is already set

  const write = async () => {
    const data = next;
    if (data === null) return; // a later save took it along
    next = null;
    try {
      const file = await open(tmp, 'w');
      try {
        await file.writeFile(data);
        await file.sync();
      } finally { await file.close(); }
      await rename(tmp, path);
      failed = 0;
    } catch (e) {
      next ??= data;
      if (!waiting) {
        waiting = true;
        setTimer(() => { waiting = false; void flush(); }, RETRY[Math.min(failed++, RETRY.length - 1)]);
      }
      if (!complained) console.warn(`${stamp()} could not save what the alerts remember: ${(e as Error).message}`);
      complained = true;
    }
  };
  const flush = () => (chain = chain.then(write));

  return {
    load(): unknown {
      try {
        if (statSync(path).size > maxBytes) return undefined;
        return JSON.parse(readFileSync(path, 'utf8'));
      } catch { return undefined; }
    },
    // Returns at once: an alert never waits for the disk.
    save(state: unknown): void {
      next = JSON.stringify(state);
      void flush();
    },
    flush,
  };
}
