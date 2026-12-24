// A picture of one of the laptop's screens, for the phone's Screen and Touchpad pages. The capture itself is a Source (the real one runs
// its own PowerShell, never the shared helper), so a slow or failing capture can never stall volume, music or the clipboard.
import { stamp } from './log.ts';

export type ScreenInfo = { id: number; name: string; w: number; h: number; primary: boolean };
type Picture = { jpeg: string; w: number; h: number; pointer?: { x: number; y: number } }; // jpeg = data URL; pointer: in the picture's own pixels
export type ScreenShot = Picture & { at: number };
// follow: the screen the pointer is on, whatever screenId says; near (width / height): only a piece of that shape around the pointer
export type PeekAsk = { screenId: number | undefined; maxSide: number; quality: number; follow?: true; near?: number };
export type ScreenSource = {
  list(): Promise<ScreenInfo[]>;
  // screenId undefined = the primary screen. An id that does not exist is a CaptureError with stage 'noscreen'.
  peek(o: PeekAsk): Promise<Picture>;
};
export type ScreenHub = { list(): Promise<ScreenInfo[]>; peek(a: { [K in keyof PeekAsk]?: unknown }): Promise<ScreenShot> };

// A failed capture: `stage` and `type` are short plain words for the agent's own log (never message text, never paths).
export class CaptureError extends Error {
  stage: string;
  type: string;
  constructor(stage: string, type = '-') { super(`capture failed at ${stage}`); this.stage = stage; this.type = type; }
}

export const CAPTURE_FAILED = "Couldn't capture the screen. The laptop may be locked.";
export const JPEG_PREFIX = 'data:image/jpeg;base64,';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
export const MAX_IMAGE_CHARS = 8 * 1024 * 1024;

const clamp = (v: unknown, lo: number, hi: number, dflt: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
export const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
export const word = (v: unknown, dflt: string) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(v) ? v : dflt);

export function createScreen(o: { source: ScreenSource; now?: () => number; listTtlMs?: number; timeoutMs?: number; log?: (m: string) => void }): ScreenHub {
  const { source, now = Date.now, listTtlMs = 5000, timeoutMs = 9500, log = (m: string) => console.warn(`${stamp()} ${m}`) } = o;

  // Every call into the source goes through one queue: the real source runs one process at a time and refuses a second.
  // Each call has its own limit, so a source that never answers cannot hold the queue forever.
  let tail: Promise<unknown> = Promise.resolve();
  const queued = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(() => new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new CaptureError('timeout')), timeoutMs);
      fn().then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    }));
    tail = run.catch(() => {});
    return run;
  };
  // At most one log line per distinct what/stage/type per minute; what was held back is counted on the next line.
  const logged = new Map<string, { at: number; hidden: number }>();
  const fail = (what: string, e: unknown): Error => {
    const stage = word((e as CaptureError)?.stage, 'unknown'), type = word((e as CaptureError)?.type, word((e as Error)?.name, '-'));
    const key = `${what}/${stage}/${type}`, t = now(), seen = logged.get(key);
    if (!seen || t - seen.at >= 60_000) {
      log(`${what} failed (${stage}/${type})${seen && seen.hidden ? ` (and ${seen.hidden} more)` : ''}`);
      logged.set(key, { at: t, hidden: 0 });
      if (logged.size > 50) for (const [k, v] of logged) if (t - v.at >= 60_000 && v.hidden === 0) logged.delete(k);
    } else seen.hidden++;
    return new Error(CAPTURE_FAILED);
  };

  let cache: { at: number; screens: ScreenInfo[] } | null = null;
  const fresh = () => (cache && now() - cache.at < listTtlMs ? cache.screens : null);
  let listing: Promise<ScreenInfo[]> | null = null;
  const list = async (): Promise<ScreenInfo[]> => {
    const hit = fresh();
    if (hit) return hit;
    listing ??= queued(async () => {
      const screens = await source.list();
      if (!Array.isArray(screens)) throw new CaptureError('badresult');
      cache = { at: now(), screens };
      return screens;
    }).catch((e) => { cache = null; throw fail('screen.list', e); }).finally(() => { listing = null; });
    return listing;
  };

  const running = new Map<string, Promise<ScreenShot>>();
  return {
    list,
    peek(a) {
      const maxSide = clamp(a.maxSide, 400, 2000, 1400), quality = clamp(a.quality, 40, 90, 70);
      const given = a.screenId;
      if (given !== undefined && !(typeof given === 'number' && Number.isInteger(given) && given >= 0)) return Promise.reject(new Error('Which screen?'));
      const shape = typeof a.near === 'number' && a.near > 0 ? Math.min(3, Math.max(0.3, a.near)) : undefined;
      const ask: PeekAsk = { screenId: given, maxSide, quality, ...(a.follow === true ? { follow: true, ...(shape ? { near: shape } : {}) } : {}) };
      const key = JSON.stringify(ask);
      const shared = running.get(key);
      if (shared) return shared;
      // The id goes straight to the capture, which answers 'noscreen' for one that does not exist.
      const p = queued(async () => {
        const r = await source.peek(ask);
        if (!r || typeof r.jpeg !== 'string' || !r.jpeg.startsWith(JPEG_PREFIX) || r.jpeg.length > MAX_IMAGE_CHARS
          || !BASE64.test(r.jpeg.slice(JPEG_PREFIX.length)) || !posInt(r.w) || !posInt(r.h)) throw new CaptureError('badresult');
        return { jpeg: r.jpeg, w: r.w, h: r.h, ...(r.pointer ? { pointer: r.pointer } : {}), at: now() };
      }).catch((e) => {
        cache = null; // the screens may have changed (a monitor unplugged): list again next time
        if ((e as CaptureError)?.stage === 'noscreen') throw new Error('Which screen?');
        throw fail('screen.peek', e);
      }).finally(() => { running.delete(key); });
      running.set(key, p);
      return p;
    },
  };
}

// A real, tiny JPEG (one pixel). A COM segment right after SOI carries the request so tests can read what was asked for.
const PIXEL = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCnRRRXsnkn/9k=', 'base64');
const FAKE_SCREENS: ScreenInfo[] = [
  { id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true },
  { id: 1, name: 'Screen 2', w: 2560, h: 1440, primary: false },
];

export function fakeScreenSource(): ScreenSource {
  return {
    async list() { return FAKE_SCREENS.map((s) => ({ ...s })); },
    async peek({ screenId: asked, maxSide, quality, follow, near }) {
      const screenId = asked ?? 0;
      const s = FAKE_SCREENS.find((x) => x.id === screenId);
      if (!s) throw new CaptureError('noscreen');
      const k = Math.min(1, maxSide / Math.max(s.w, s.h));
      const text = Buffer.from(`dashy-fake screenId=${screenId} maxSide=${maxSide} quality=${quality}`, 'latin1');
      const com = Buffer.alloc(4 + text.length);
      com.writeUInt16BE(0xfffe, 0); com.writeUInt16BE(2 + text.length, 2); text.copy(com, 4);
      const jpeg = Buffer.concat([PIXEL.subarray(0, 2), com, PIXEL.subarray(2)]);
      const w = Math.max(1, Math.round(s.w * k)), h = near ? Math.max(1, Math.round(w / near)) : Math.max(1, Math.round(s.h * k));
      return { jpeg: JPEG_PREFIX + jpeg.toString('base64'), w, h, ...(follow ? { pointer: { x: Math.round(w / 2), y: Math.round(h / 2) } } : {}) };
    },
  };
}
