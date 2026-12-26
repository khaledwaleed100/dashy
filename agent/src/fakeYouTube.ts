import type { YtAccount, YtResult, YtState } from './protocol.ts';
import type { YouTube } from './youtube.ts';
import { createQueue } from './ytQueue.ts';

const thumb = (h: number) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="hsl(${h},70%,35%)"/><path d="M65 30v30l28-15z" fill="#fff" fill-opacity=".8"/></svg>`).toString('base64')}`;
const RESULTS = (q: string): YtResult[] => [
  { kind: 'playlist', id: 'PLfakefakefake1', title: `${q} – study playlist`, channel: 'Night Owl', duration: '5 videos', thumb: thumb(95) },
  { kind: 'video', id: 'AAAAAAAAAAA', title: `${q} – live session`, channel: 'Studio One', duration: '12:04', thumb: thumb(160) },
  { kind: 'video', id: 'BBBBBBBBBBB', title: `Best of ${q} (full mix)`, channel: 'Night Owl', duration: '58:31', thumb: thumb(270) },
  { kind: 'video', id: 'CCCCCCCCCCC', title: `${q} explained in 5 minutes`, channel: 'Quick Facts', duration: '5:12', thumb: thumb(30) },
  { kind: 'video', id: 'DDDDDDDDDDD', title: `${q} | official video`, channel: 'Label Records', duration: '3:47', thumb: thumb(200) },
];

const QUEUE = [
  { id: 'QQQQQQQQQQ1', title: 'Rain on the window (lofi)', duration: '3:12' },
  { id: 'QQQQQQQQQQ2', title: 'Late night keys', duration: '2:58' },
  { id: 'QQQQQQQQQQ3', title: 'موسيقى هادئة للدراسة', duration: '4:20' },
  { id: 'QQQQQQQQQQ4', title: 'Slow coffee', duration: '3:40' },
  { id: 'QQQQQQQQQQ5', title: 'Last train home', duration: '5:05' },
];

// Simulated YouTube for development and non-Windows machines.
export function fakeYouTube(opts: { onAccount?: (a: YtAccount, timedOut: boolean) => void } = {}): YouTube {
  const FAKE_AVATAR = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#6b8afd"/></svg>').toString('base64')}`;
  let cur: { title: string; duration: number } | null = null;
  let playing = false, pos = 0, last = Date.now(), volume = 80, signedIn = false, browser: 'chrome' | 'edge' = 'chrome';
  let queue: number | null = null; // index in QUEUE when a playlist is playing
  const mine = createQueue(); // the person's own up-next list
  const tick = () => { const n = Date.now(); if (playing && cur) pos = Math.min(cur.duration, pos + (n - last) / 1000); last = n; };
  const need = () => { if (!cur) throw new Error('Nothing is playing on the laptop.'); tick(); return cur; };
  const start = (title: string) => { cur = { title, duration: 240 }; playing = true; pos = 0; last = Date.now(); };
  const play = (i: number) => { queue = i; start(QUEUE[i].title); };
  return {
    open: async (url) => {
      const u = new URL(url);
      if (u.searchParams.get('list')) play(0); else { queue = null; start(`Video from ${u.searchParams.get('v') ?? 'link'}`); }
    },
    search: async (q) => RESULTS(q),
    state: async (): Promise<YtState | null> => (cur ? (tick(), {
      title: cur.title, playing, ended: false, position: Math.round(pos * 10) / 10, duration: cur.duration, volume, muted: false, ad: false, url: 'https://www.youtube.com/watch?v=fake',
      playlist: queue === null ? null : { title: 'Study mix', items: QUEUE.map((q, i) => ({ ...q, current: i === queue })) },
    }) : null),
    playPause: async () => { need(); playing = !playing; },
    seek: async (a) => { const c = need(); pos = Math.max(0, Math.min(c.duration, a.to ?? pos + (a.delta ?? 0))); },
    volume: async (l) => { need(); volume = l; },
    fullscreen: async () => { need(); },
    next: async () => {
      const n = mine.shift();
      if (n) { queue = null; start(n.title); return; }
      need(); if (queue !== null) { if (queue + 1 >= QUEUE.length) throw new Error("There's no next video here."); play(queue + 1); } else start('Next video');
    },
    queue: async () => mine.list(),
    queueAdd: async (item, next) => { mine.add({ ...item, thumb: thumb(item.id.charCodeAt(0) * 7 % 360) }, !!next); },
    queueRemove: async (id) => { mine.remove(id); },
    queueClear: async () => { mine.clear(); },
    prev: async () => { need(); if (queue === null || queue === 0) throw new Error("There's no previous video here."); play(queue - 1); },
    jump: async (id) => { const i = QUEUE.findIndex((q) => q.id === id); if (i < 0) throw new Error("Couldn't jump to that video."); play(i); },
    signIn: async () => { const t = setTimeout(() => { signedIn = true; opts.onAccount?.({ signedIn: true, avatar: null, name: null }, false); }, 3000); t.unref?.(); },
    account: async (): Promise<YtAccount> => ({ signedIn, avatar: signedIn ? FAKE_AVATAR : null, name: signedIn ? 'Rabtix tester' : null }),
    browsers: async () => [{ id: 'chrome' as const, name: 'Chrome', current: browser === 'chrome' }, { id: 'edge' as const, name: 'Edge', current: browser === 'edge' }],
    setBrowser: async (id) => { if (id !== 'chrome' && id !== 'edge') throw new Error("That browser isn't installed on this laptop."); browser = id; },
  };
}
