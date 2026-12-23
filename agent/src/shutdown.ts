// When the agent is stopped (Ctrl+C, closing its window) nothing may stay held down on the laptop: release it, and save
// what `also` holds beside it (neither waits for the other), but never wait more than waitMs before exiting.
export type ShutdownProcess = { on(ev: string, fn: () => void): unknown; exit(code?: number): unknown };

export function installShutdownRelease(input: { release(): Promise<void> }, proc: ShutdownProcess, waitMs = 1000, also: (() => Promise<void>)[] = []): () => void {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    let h: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((r) => { h = setTimeout(r, waitMs); });
    const jobs = [() => input.release(), ...also].map((job) => Promise.resolve().then(job));
    Promise.race([Promise.allSettled(jobs), limit]).then(() => { clearTimeout(h); proc.exit(0); });
  };
  for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK']) proc.on(sig, stop);
  proc.on('exit', () => { if (!stopping) void Promise.resolve().then(() => input.release()).catch(() => {}); }); // best effort: nothing can be awaited here
  return stop; // Quit in the window ends the same way
}
