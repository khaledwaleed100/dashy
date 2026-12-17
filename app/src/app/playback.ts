import type { LyricLine, TrackState } from './protocol';

/** Where the song is now: the laptop reports once a second, in between we count forward ourselves. */
export const positionAt = (t: TrackState, now: number): number =>
  t.playing ? Math.min(t.duration, t.position + (now - t.at) / 1000) : t.position;

/** Index of the lyric line being sung (-1 before the first line). Lines are sorted by time. */
export function activeLine(lines: LyricLine[], pos: number): number {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/** Brighten the average colour of a cover so it works as a glow / progress accent. */
export function vivid(r: number, g: number, b: number, light = false): string {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 12) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round((h * 60 + 360) % 360);
  }
  return light ? `hsl(${h}, 75%, 38%)` : `hsl(${h}, 80%, 60%)`; // darker on a light page so it reads as text
}
