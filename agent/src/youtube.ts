import type { BrowserChoice, BrowserId } from './browsers.ts';
import type { Cdp } from './cdp.ts';
import type { YtAccount, YtResult, YtState } from './protocol.ts';
import { createQueue, type QueueItem } from './ytQueue.ts';
import { ACCOUNT_JS, SIGNIN_URL, clickJs, jumpJs, FULLSCREEN_JS, PLAY_PAUSE_JS, searchJs, searchUrl, seekJs, STATE_JS, volumeJs, watchUrl } from './youtubeScripts.ts';

export interface YouTube {
  open(url: string): Promise<void>;
  search(query: string): Promise<YtResult[]>;
  state(): Promise<YtState | null>;
  playPause(): Promise<void>;
  seek(a: { delta?: number; to?: number }): Promise<void>;
  volume(level: number): Promise<void>;
  fullscreen(): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  jump(videoId: string): Promise<void>;
  queue(): Promise<QueueItem[]>;
  queueAdd(item: { id: string; title: string; channel: string; duration: string }, next?: boolean): Promise<void>;
  queueRemove(videoId: string): Promise<void>;
  queueClear(): Promise<void>;
  signIn(): Promise<void>;
  account(): Promise<YtAccount>;
  browsers(): Promise<{ id: BrowserId; name: string; current: boolean }[]>;
  setBrowser(id: BrowserId): Promise<void>;
}

const notRunning = <T>(v: T) => (e: Error) => { if (e.message === 'NOT_RUNNING') return v; throw e; };
const SIGNED_OUT: YtAccount = { signedIn: false, avatar: null, name: null };
const NOTHING = 'Nothing is playing on the laptop.';

export function createYouTube(connect: (launch: boolean) => Promise<Cdp>, opts: { pollMs?: number; searchTimeoutMs?: number; watchMs?: number; choice?: BrowserChoice; onAccount?: (a: YtAccount, timedOut: boolean) => void; signInPollMs?: number; signInTimeoutMs?: number; avatarGraceMs?: number } = {}): YouTube {
  const { pollMs = 400, searchTimeoutMs = 8000, watchMs = 700, signInPollMs = 1000, signInTimeoutMs = 300_000, avatarGraceMs = 4000 } = opts;
  const q = createQueue();
  let watcher: ReturnType<typeof setInterval> | null = null;
  let advancedFrom = ''; // the video we already moved on from, so one ending never advances twice

  // While something is queued, move on when the playing video is about to end (a moment before YouTube's own autoplay would).
  const watch = () => {
    if (watcher) return;
    watcher = setInterval(async () => {
      if (!q.list().length) { clearInterval(watcher!); watcher = null; return; }
      try {
        const s = await use((c) => c.evaluate<YtState | null>(STATE_JS), false).catch(() => null);
        if (!s || s.ad) return;
        const id = new URL(s.url).searchParams.get('v') ?? '';
        const ending = s.ended || (s.playing && s.duration > 0 && s.duration - s.position <= 1.2);
        if (!ending || id === advancedFrom) return;
        advancedFrom = id;
        const n = q.shift();
        if (n) await use((c) => c.navigate(watchUrl(n.id)));
      } catch { /* try again on the next tick */ }
    }, watchMs);
    watcher.unref?.();
  };
  let cdp: Cdp | null = null;

  // Chrome can be closed by the user at any time: reconnect (relaunching if needed) once, then give up.
  async function use<T>(fn: (c: Cdp) => Promise<T>, launch = true): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        if (!cdp) { const c = await connect(launch); c.onClose(() => { if (cdp === c) cdp = null; }); cdp = c; }
        return await fn(cdp);
      } catch (e) {
        if ((e as Error).message === 'CDP_CLOSED' && attempt === 0) { cdp = null; continue; }
        throw e;
      }
    }
  }
  // never launches a browser; "not running" counts as signed out
  // onYt=false means "not on a YouTube page" (Google redirect/chooser pages, YouTube still loading): signedIn is unknown there
  const readRaw = async (): Promise<{ a: YtAccount; onYt: boolean }> => {
    const r = await use((c) => c.evaluate<(Partial<YtAccount> & { onYt?: boolean }) | null | undefined>(ACCOUNT_JS), false).catch(notRunning(null));
    if (!r || typeof r !== 'object') return { a: { ...SIGNED_OUT }, onYt: true };
    return { a: { signedIn: r.signedIn === true, avatar: typeof r.avatar === 'string' ? r.avatar : null, name: typeof r.name === 'string' ? r.name : null }, onYt: r.onYt !== false };
  };
  const readAccount = async (): Promise<YtAccount> => (await readRaw()).a;
  // baseline for a watch: off-YouTube or unreadable counts as signed out
  const readBaseline = async (): Promise<YtAccount> => { try { const r = await readRaw(); return r.onYt ? r.a : { ...SIGNED_OUT }; } catch { return { ...SIGNED_OUT }; } };
  let deadline = 0;
  let signInWatch: ReturnType<typeof setInterval> | null = null;
  const watchSignIn = async (first: YtAccount | null) => {
    deadline = Date.now() + signInTimeoutMs;
    if (signInWatch) return;
    const base = first ?? await readBaseline(); // re-entry whose earlier watch already finished: take a fresh baseline
    if (signInWatch) return;
    let busy = false;
    let seenAt = 0; // when signed-in first showed without a picture
    let sawOut = false; // a signed-out state (e.g. the account chooser) was seen during this watch
    const timer = signInWatch = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        let a = { ...SIGNED_OUT };
        let onYt = false; // unknown until read
        try { ({ a, onYt } = await readRaw()); } catch { /* keep trying until the timeout */ }
        if (signInWatch !== timer) return;
        if (a.signedIn && !a.avatar) { // the picture can render a moment after the flag: give it a few ticks
          seenAt ||= Date.now();
          if (Date.now() - seenAt < avatarGraceMs) return;
        }
        if (onYt && !a.signedIn) sawOut = true; // off-YouTube pages are unknown, not signed out
        // already signed in when the watch began (Switch account): the old account doesn't count as success
        const changed = (n: string | null, o: string | null) => n !== null && n !== o;
        const qualifies = onYt && a.signedIn && (!base.signedIn || sawOut || changed(a.avatar, base.avatar) || changed(a.name, base.name)); // (name is always null today, so that part is dormant)
        const timedOut = !qualifies && Date.now() >= deadline;
        if (!qualifies && !timedOut) return;
        clearInterval(timer); signInWatch = null;
        opts.onAccount?.(a, timedOut);
      } finally { busy = false; }
    }, signInPollMs);
    timer.unref?.();
  };
  const ok = async (js: string, fail: string, gesture = false) => {
    if (!(await use((c) => c.evaluate<boolean>(js, gesture)))) throw new Error(fail);
  };

  return {
    open: (url) => use((c) => c.navigate(url)),
    async search(query) {
      await use((c) => c.navigate(searchUrl(query)));
      const deadline = Date.now() + searchTimeoutMs;
      while (Date.now() < deadline) {
        const r = await use((c) => c.evaluate<(Omit<YtResult, 'thumb'> & { thumb?: string })[] | null>(searchJs(query)));
        if (Array.isArray(r)) return r.map((v) => ({ ...v, thumb: v.thumb || (v.kind === 'video' ? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` : '') }));
        await new Promise((res) => setTimeout(res, pollMs));
      }
      throw new Error('YouTube search timed out. Is the laptop online?');
    },
    // polled by the app: must not start Chrome if the user closed it
    state: () => use((c) => c.evaluate<YtState | null>(STATE_JS), false).catch(notRunning(null)),
    playPause: () => ok(PLAY_PAUSE_JS, NOTHING),
    seek: (a) => ok(seekJs(a), NOTHING),
    volume: (l) => ok(volumeJs(l), NOTHING),
    fullscreen: () => ok(FULLSCREEN_JS, NOTHING, true),
    // your queue first; with nothing queued, the page's own Next (playlist or suggestion)
    next: async () => {
      const n = q.shift();
      if (n) { await use((c) => c.navigate(watchUrl(n.id))); return; }
      await ok(clickJs('.ytp-next-button'), "There's no next video here.");
    },
    queue: async () => q.list(),
    queueAdd: async (item, next = false) => {
      if (!q.add({ ...item, thumb: `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg` }, next)) throw new Error('Your queue is full (50 videos).');
      watch();
    },
    queueRemove: async (id) => { q.remove(id); },
    queueClear: async () => { q.clear(); },
    jump: (id) => ok(jumpJs(id), "Couldn't jump to that video."),
    signIn: async () => {
      // a fresh watch first notes who is signed in now (never launching a browser); a re-entry only re-navigates
      const base = signInWatch ? null : await readBaseline();
      await use((c) => c.navigate(SIGNIN_URL));
      await watchSignIn(base);
    },
    account: readAccount,
    browsers: async () => opts.choice?.browsers() ?? [],
    setBrowser: async (id) => {
      if (!opts.choice) throw new Error('Choosing a browser is not available on this laptop.');
      await opts.choice.setBrowser(id, () => {
        if (signInWatch) { clearInterval(signInWatch); signInWatch = null; } // a watcher for the old browser must not report on the new one
        const c = cdp; cdp = null; try { c?.close(); } catch { /* already closed */ }
      });
    },
    prev: () => ok(clickJs('.ytp-prev-button'), "There's no previous video here."),
  };
}

export { watchUrl };
