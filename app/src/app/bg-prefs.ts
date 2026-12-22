export type BgPrefs = { photo: boolean; blur: number; darken: number; photoAccents: boolean };

export const BG_DEFAULT: BgPrefs = { photo: false, blur: 6, darken: 30, photoAccents: true };
export const BLUR_RANGE = { min: 0, max: 40 } as const; // 0: the photo as it is
export const DARKEN_RANGE = { min: 0, max: 60 } as const;
const KEY = 'bg-v1';
const BLURS_PHOTO = 2; // saved as `v`: until then blur (8 to 40) was for the cards only, and as much over the whole photo hides it

const clamp = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, Math.round(v)));
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function loadBg(storage: Storage = localStorage): BgPrefs {
  try {
    const s: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    if (s && typeof s === 'object') {
      const p = s as Record<string, unknown>;
      if (typeof p['photo'] === 'boolean' && num(p['blur']) && num(p['darken']) && typeof p['photoAccents'] === 'boolean') {
        return { photo: p['photo'], blur: Math.min(clamp(p['blur'], BLUR_RANGE), p['v'] === BLURS_PHOTO ? BLUR_RANGE.max : BG_DEFAULT.blur), darken: clamp(p['darken'], DARKEN_RANGE), photoAccents: p['photoAccents'] };
      }
    }
  } catch { /* fall through to the default */ }
  return { ...BG_DEFAULT };
}

export function saveBg(p: BgPrefs, storage: Storage = localStorage): void {
  try { storage.setItem(KEY, JSON.stringify({ ...p, v: BLURS_PHOTO })); } catch { /* storage full or blocked: the choice lasts until the app closes */ }
}
