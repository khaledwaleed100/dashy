import { parseLrc } from './lrc.ts';
import type { Lyrics, NowPlaying } from './protocol.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Looks lyrics up on LRCLIB (free, synced lyrics). Any failure means "no lyrics", never an error.
export function createLyricsFetcher(fetchFn: Fetch = fetch) {
  const cache = new Map<string, Promise<Lyrics | null>>();
  const load = async (t: NowPlaying): Promise<Lyrics | null> => {
    try {
      const q = new URLSearchParams({ artist_name: t.artist, track_name: t.title, album_name: t.album, duration: String(Math.round(t.duration)) });
      const r = await fetchFn(`https://lrclib.net/api/get?${q}`, { headers: { 'User-Agent': 'laptop-dashboard' }, signal: AbortSignal.timeout(4000) });
      if (!r.ok) return null;
      const j = (await r.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null };
      const synced = j.syncedLyrics ? parseLrc(j.syncedLyrics) : [];
      if (synced.length) return { synced: true, lines: synced };
      const plain = (j.plainLyrics ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      return plain.length ? { synced: false, lines: plain.map((text) => ({ t: 0, text })) } : null;
    } catch {
      return null;
    }
  };
  return (t: NowPlaying) => {
    if (!cache.has(t.key)) cache.set(t.key, load(t));
    return cache.get(t.key)!;
  };
}
