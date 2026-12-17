import type { Lyrics, NowPlaying, ServerMsg } from './protocol.ts';

export type MediaSource = { read(): Promise<NowPlaying | null>; art(): Promise<string | null> };
export const noMedia: MediaSource = { read: async () => null, art: async () => null };

// Polls what's playing, tells clients, and fetches art + lyrics once per track.
export function createMediaHub(o: { source: MediaSource; lyrics: (t: NowPlaying) => Promise<Lyrics | null>; emit: (m: ServerMsg) => void }) {
  let track: NowPlaying | null = null;
  let art: ServerMsg | null = null;
  let lyrics: ServerMsg | null = null;

  const keep = (m: ServerMsg) => (m.type === 'art' ? (art = m) : (lyrics = m), o.emit(m));

  return {
    async poll(): Promise<void> {
      const prev = track?.key;
      track = await o.source.read().catch(() => null);
      o.emit({ type: 'nowPlaying', track });
      if (!track || track.key === prev) return;
      const key = track.key, t = track;
      art = lyrics = null;
      // results arriving after the song changed again are dropped
      void o.source.art().catch(() => null).then((data) => { if (track?.key === key) keep({ type: 'art', key, data }); });
      void o.lyrics(t).then((l) => { if (track?.key === key) keep({ type: 'lyrics', key, synced: l?.synced ?? false, lines: l?.lines ?? null }); });
    },
    snapshot(): ServerMsg[] {
      return [{ type: 'nowPlaying', track }, ...(track && art ? [art] : []), ...(track && lyrics ? [lyrics] : [])];
    },
  };
}
