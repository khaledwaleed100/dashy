// Screen peek: a picture of one of the laptop's screens for the phone. The capture itself is a Source (the real one runs its own
// short-lived PowerShell, never the shared helper), so a slow or failing capture can never stall volume, music or the clipboard.
export type ScreenInfo = { id: number; name: string; w: number; h: number; primary: boolean };
export type ScreenShot = { jpeg: string; w: number; h: number; at: number }; // jpeg = data URL
export type ScreenSource = {
  list(): Promise<ScreenInfo[]>;
  peek(o: { screenId: number; maxSide: number; quality: number }): Promise<{ jpeg: string; w: number; h: number }>;
};
export type ScreenHub = { list(): Promise<ScreenInfo[]>; peek(a: { screenId?: unknown; maxSide?: unknown; quality?: unknown }): Promise<ScreenShot> };

export const CAPTURE_FAILED = "Couldn't capture the screen. The laptop may be locked.";
const JPEG_PREFIX = 'data:image/jpeg;base64,';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const clamp = (v: unknown, lo: number, hi: number, dflt: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

export function createScreen(o: { source: ScreenSource; now?: () => number; listTtlMs?: number }): ScreenHub {
  const { source, now = Date.now, listTtlMs = 5000 } = o;

  // Every call into the source goes through one queue: the real source runs one process at a time and refuses a second.
  let tail: Promise<unknown> = Promise.resolve();
  const queued = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };

  let cache: { at: number; screens: ScreenInfo[] } | null = null;
  const fresh = () => (cache && now() - cache.at < listTtlMs ? cache.screens : null);
  // Only ever called from inside the queue, so it never overlaps another call into the source.
  const scanNow = async (): Promise<ScreenInfo[]> => {
    const hit = fresh();
    if (hit) return hit;
    try {
      const screens = await source.list();
      if (!Array.isArray(screens)) throw new Error('bad list');
      cache = { at: now(), screens };
      return screens;
    } catch { throw new Error(CAPTURE_FAILED); }
  };
  let listing: Promise<ScreenInfo[]> | null = null;
  const list = async (): Promise<ScreenInfo[]> => {
    const hit = fresh();
    if (hit) return hit;
    listing ??= queued(scanNow).finally(() => { listing = null; });
    return listing;
  };

  const running = new Map<string, Promise<ScreenShot>>();
  return {
    list,
    peek(a) {
      const maxSide = clamp(a.maxSide, 400, 2000, 1400), quality = clamp(a.quality, 40, 90, 70);
      const given = a.screenId;
      if (given !== undefined && !(typeof given === 'number' && Number.isInteger(given) && given >= 0)) return Promise.reject(new Error('Which screen?'));
      const key = `${given ?? 'primary'}|${maxSide}|${quality}`;
      const shared = running.get(key);
      if (shared) return shared;
      const p = queued(async () => {
        const screens = await scanNow();
        const screen = given === undefined ? (screens.find((s) => s.primary) ?? screens[0]) : screens.find((s) => s.id === given);
        if (!screen) { if (given === undefined) throw new Error(CAPTURE_FAILED); throw new Error('Which screen?'); }
        let r: { jpeg: string; w: number; h: number };
        try { r = await source.peek({ screenId: screen.id, maxSide, quality }); } catch { throw new Error(CAPTURE_FAILED); }
        if (!r || typeof r.jpeg !== 'string' || !r.jpeg.startsWith(JPEG_PREFIX) || !BASE64.test(r.jpeg.slice(JPEG_PREFIX.length)) || !posInt(r.w) || !posInt(r.h)) throw new Error(CAPTURE_FAILED);
        return { jpeg: r.jpeg, w: r.w, h: r.h, at: now() };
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
    async peek({ screenId, maxSide, quality }) {
      const s = FAKE_SCREENS.find((x) => x.id === screenId);
      if (!s) throw new Error('no such screen');
      const k = Math.min(1, maxSide / Math.max(s.w, s.h));
      const text = Buffer.from(`dashy-fake screenId=${screenId} maxSide=${maxSide} quality=${quality}`, 'latin1');
      const com = Buffer.alloc(4 + text.length);
      com.writeUInt16BE(0xfffe, 0); com.writeUInt16BE(2 + text.length, 2); text.copy(com, 4);
      const jpeg = Buffer.concat([PIXEL.subarray(0, 2), com, PIXEL.subarray(2)]);
      return { jpeg: 'data:image/jpeg;base64,' + jpeg.toString('base64'), w: Math.max(1, Math.round(s.w * k)), h: Math.max(1, Math.round(s.h * k)) };
    },
  };
}
