import type { Cdp } from './cdp.ts';
import type { YtResult, YtState } from './protocol.ts';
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
  signIn(): Promise<void>;
  account(): Promise<{ signedIn: boolean }>;
}

const notRunning = <T>(v: T) => (e: Error) => { if (e.message === 'NOT_RUNNING') return v; throw e; };
const NOTHING = 'Nothing is playing on the laptop.';

export function createYouTube(connect: (launch: boolean) => Promise<Cdp>, opts: { pollMs?: number; searchTimeoutMs?: number } = {}): YouTube {
  const { pollMs = 400, searchTimeoutMs = 8000 } = opts;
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
    next: () => ok(clickJs('.ytp-next-button'), "There's no next video here."),
    jump: (id) => ok(jumpJs(id), "Couldn't jump to that video."),
    signIn: () => use((c) => c.navigate(SIGNIN_URL)),
    account: async () => ({ signedIn: (await use((c) => c.evaluate<boolean | undefined>(ACCOUNT_JS), false).catch(notRunning(false))) === true }),
    prev: () => ok(clickJs('.ytp-prev-button'), "There's no previous video here."),
  };
}

export { watchUrl };
