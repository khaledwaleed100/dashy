import type { YtResult, YtState } from './protocol.ts';
import type { YouTube } from './youtube.ts';

const thumb = (h: number) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="hsl(${h},70%,35%)"/><path d="M65 30v30l28-15z" fill="#fff" fill-opacity=".8"/></svg>`).toString('base64')}`;
const RESULTS = (q: string): YtResult[] => [
  { id: 'AAAAAAAAAAA', title: `${q} – live session`, channel: 'Studio One', duration: '12:04', thumb: thumb(160) },
  { id: 'BBBBBBBBBBB', title: `Best of ${q} (full mix)`, channel: 'Night Owl', duration: '58:31', thumb: thumb(270) },
  { id: 'CCCCCCCCCCC', title: `${q} explained in 5 minutes`, channel: 'Quick Facts', duration: '5:12', thumb: thumb(30) },
  { id: 'DDDDDDDDDDD', title: `${q} | official video`, channel: 'Label Records', duration: '3:47', thumb: thumb(200) },
];

// Simulated YouTube for development and non-Windows machines.
export function fakeYouTube(): YouTube {
  let cur: { title: string; duration: number } | null = null;
  let playing = false, pos = 0, last = Date.now(), volume = 80, signedIn = false;
  const tick = () => { const n = Date.now(); if (playing && cur) pos = Math.min(cur.duration, pos + (n - last) / 1000); last = n; };
  const need = () => { if (!cur) throw new Error('Nothing is playing on the laptop.'); tick(); return cur; };
  const start = (title: string) => { cur = { title, duration: 240 }; playing = true; pos = 0; last = Date.now(); };
  return {
    open: async (url) => start(`Video from ${new URL(url).searchParams.get('v') ?? 'link'}`),
    search: async (q) => RESULTS(q),
    state: async (): Promise<YtState | null> => (cur ? (tick(), { title: cur.title, playing, position: Math.round(pos * 10) / 10, duration: cur.duration, volume, muted: false, ad: false, url: 'https://www.youtube.com/watch?v=fake' }) : null),
    playPause: async () => { need(); playing = !playing; },
    seek: async (a) => { const c = need(); pos = Math.max(0, Math.min(c.duration, a.to ?? pos + (a.delta ?? 0))); },
    volume: async (l) => { need(); volume = l; },
    fullscreen: async () => { need(); },
    next: async () => { need(); start('Next video'); },
    prev: async () => { throw new Error("There's no previous video here."); },
    signIn: async () => { signedIn = true; },
    account: async () => ({ signedIn }),
  };
}
