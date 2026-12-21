export const CLIP_SEEN_KEY = 'clip-seen-at-v1';

type Clip = { at: number; from: 'laptop' | 'phone' };

/** Laptop clips newer (by their timestamp) than the newest one the user has already looked at. */
export function unseenClips(clips: Clip[], lastSeenAt: number): number {
  return clips.filter((c) => c.from === 'laptop' && c.at > lastSeenAt).length;
}

/** The stored "seen" time. When there is none (first run), the current newest clip becomes the baseline, so old clips never show as new. */
export function readClipSeen(clips: { at: number }[]): number {
  const raw = localStorage.getItem(CLIP_SEEN_KEY);
  const n = raw === null ? NaN : Number(raw);
  if (Number.isFinite(n)) return n;
  const base = clips.length ? Math.max(...clips.map((c) => c.at)) : Date.now();
  localStorage.setItem(CLIP_SEEN_KEY, String(base));
  return base;
}

export function writeClipSeen(clips: { at: number }[]): void {
  if (clips.length) localStorage.setItem(CLIP_SEEN_KEY, String(Math.max(...clips.map((c) => c.at))));
}
