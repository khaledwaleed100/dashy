export const CLIP_SEEN_KEY = 'clip-seen-v1';

/** Laptop clips newer than the newest one the user has already looked at. */
export function unseenClips(clips: { id: number; from: 'laptop' | 'phone' }[], lastSeenId: number): number {
  return clips.filter((c) => c.from === 'laptop' && c.id > lastSeenId).length;
}

export function readClipSeen(): number {
  const n = Number(localStorage.getItem(CLIP_SEEN_KEY));
  return Number.isFinite(n) ? n : 0;
}

export function writeClipSeen(clips: { id: number }[]): void {
  if (clips.length) localStorage.setItem(CLIP_SEEN_KEY, String(Math.max(...clips.map((c) => c.id))));
}
