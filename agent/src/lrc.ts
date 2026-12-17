import type { LyricLine } from './protocol.ts';

// "[mm:ss.xx]text" lines; one line may carry several stamps. Metadata tags and empty lines are dropped.
export function parseLrc(text: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const lyric = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!stamps.length || !lyric) continue;
    for (const m of stamps) out.push({ t: Number(m[1]) * 60 + Number(m[2]), text: lyric });
  }
  return out.sort((a, b) => a.t - b.t);
}
