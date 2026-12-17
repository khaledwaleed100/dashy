import type { NowPlaying, Lyrics } from './protocol.ts';
import type { MediaSource } from './mediaHub.ts';

const TRACKS = [
  { title: 'Neon Nights', artist: 'The Voltage', album: 'Afterglow', duration: 96, hue: 160 },
  { title: 'Static Bloom', artist: 'Kilo Echo', album: 'Signal Garden', duration: 80, hue: 270 },
];
const WORDS = ['Lights on the highway', 'Hum of the wires', 'We were chasing the glow', 'Out past the fires', 'Say it again', 'Say it out loud', 'Every wave is a promise', 'Under the cloud'];

export const fakeLyrics = (): Lyrics => ({ synced: true, lines: WORDS.map((text, i) => ({ t: 6 + i * 4, text })) });

// Simulated player for development and non-Windows machines. `control` is what media keys do to it.
export function createFakeMedia() {
  let i = 0, playing = true, pos = 0, last = Date.now();
  const advance = () => {
    const now = Date.now();
    if (playing) pos += (now - last) / 1000;
    last = now;
    if (pos >= TRACKS[i].duration) { i = (i + 1) % TRACKS.length; pos = 0; }
  };
  const source: MediaSource = {
    read: async (): Promise<NowPlaying> => {
      advance();
      const t = TRACKS[i];
      return { key: `${t.artist}|${t.title}|${t.album}`, title: t.title, artist: t.artist, album: t.album, playing, position: Math.round(pos * 10) / 10, duration: t.duration };
    },
    art: async () => {
      const h = TRACKS[i].hue;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},90%,55%)"/><stop offset="1" stop-color="hsl(${(h + 70) % 360},80%,25%)"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="90" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="10"/><circle cx="150" cy="150" r="40" fill="#fff" fill-opacity=".25"/></svg>`;
      return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    },
  };
  const control = (k: 'playPause' | 'next' | 'prev') => {
    advance();
    if (k === 'playPause') playing = !playing;
    else { i = (i + (k === 'next' ? 1 : TRACKS.length - 1)) % TRACKS.length; pos = 0; }
  };
  return { source, control };
}
