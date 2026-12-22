import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

export type Worker = { call(op: string, level?: number, extra?: Record<string, unknown>, timeoutMs?: number): Promise<any>; fire(op: string, extra?: Record<string, unknown>): void; line(text: string): void; alive(): boolean; close(): void };

// One long-lived child process speaking JSON lines: {id, op, level} in, {id, ok, data|error} out.
// Keeping it alive avoids ~300 ms PowerShell startup on every button press.
export function createWorker(cmd: string, args: string[], opts: { timeoutMs?: number } = {}): Worker {
  const { timeoutMs = 5000 } = opts;
  let child: ChildProcess | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout }>();

  const failAll = (msg: string) => {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error(msg)); }
    pending.clear();
  };

  const start = () => {
    const c = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    // writing to a helper that just died raises EPIPE here; without a handler Node would kill the whole agent
    c.stdin!.on('error', () => {});
    createInterface({ input: c.stdout! }).on('line', (line) => {
      let r: { id: number; ok: boolean; data?: unknown; error?: string };
      try { r = JSON.parse(line); } catch { return; } // stray output (warnings) is ignored
      const p = pending.get(r.id);
      if (!p) return;
      pending.delete(r.id); clearTimeout(p.timer);
      r.ok ? p.resolve(r.data) : p.reject(new Error(r.error || 'Command failed.'));
    });
    c.on('exit', () => { if (child === c) child = null; failAll('The helper process stopped unexpectedly.'); });
    c.on('error', (e) => { if (child === c) child = null; failAll(`Could not start the helper: ${e.message}`); });
    child = c;
    return c;
  };

  // One line, no reply, no timeout. A dead helper is restarted; write errors are swallowed.
  const line = (text: string): void => { try { (child ?? start()).stdin!.write(text + '\n'); } catch { /* helper gone */ } };

  return {
    call(op, level, extra, limitMs) {
      const c = child ?? start();
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('The laptop took too long to respond.')); }, limitMs ?? timeoutMs);
        pending.set(id, { resolve, reject, timer });
        c.stdin!.write(JSON.stringify({ id, op, level, ...extra }) + '\n');
      });
    },
    line, // a plain text line, for helpers that take one (pointer movement)
    fire(op, extra) { line(JSON.stringify({ op, ...extra })); }, // the same as JSON, without an id: for fire-and-forget input
    alive() { return child !== null; },
    close() { const c = child; child = null; c?.kill(); },
  };
}
