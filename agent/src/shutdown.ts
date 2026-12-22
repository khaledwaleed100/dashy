// When the agent is stopped (Ctrl+C, closing its window) nothing may stay held down on the laptop: release first, but never wait more than waitMs.
export type ShutdownProcess = { on(ev: string, fn: () => void): unknown; exit(code?: number): unknown };

export function installShutdownRelease(input: { release(): Promise<void> }, proc: ShutdownProcess, waitMs = 1000): void {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    let h: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((r) => { h = setTimeout(r, waitMs); });
    Promise.race([Promise.resolve().then(() => input.release()).catch(() => {}), limit]).then(() => { clearTimeout(h); proc.exit(0); });
  };
  for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK']) proc.on(sig, stop);
  proc.on('exit', () => { if (!stopping) void Promise.resolve().then(() => input.release()).catch(() => {}); }); // best effort: nothing can be awaited here
}
