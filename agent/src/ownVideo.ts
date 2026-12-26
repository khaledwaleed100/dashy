// The titles of the video Rabtix's own YouTube is playing, so Media can leave it out.
// A title is kept for a moment after it changes: Windows and the page don't switch tracks at the same instant.
export function createOwnVideo(state: () => Promise<{ title: string } | null>, o: { now?: () => number; keepMs?: number; timeoutMs?: number } = {}) {
  const { now = Date.now, keepMs = 10_000, timeoutMs = 800 } = o;
  const seen = new Map<string, number>(); // title -> last time it was the playing one
  return async (): Promise<string[]> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(r, timeoutMs, null); });
    const s = await Promise.race([state().catch(() => null), late]);
    clearTimeout(timer);
    const t = now();
    if (s?.title && s.title !== 'YouTube') seen.set(s.title, t); // "YouTube" = the page hasn't named the video yet
    for (const [title, at] of seen) if (t - at > keepMs) seen.delete(title);
    return [...seen.keys()];
  };
}
