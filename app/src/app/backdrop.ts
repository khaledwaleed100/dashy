import { ChangeDetectionStrategy, Component, Injectable, InjectionToken, effect, inject, signal } from '@angular/core';
import { pickAccents } from './accent';
import { BLUR_RANGE, DARKEN_RANGE, loadBg, saveBg, type BgPrefs } from './bg-prefs';
import { photoPixels, resizePhoto } from './photo';
import { idbPhotoStore, type PhotoStore } from './photo-store';
import { applyPhotoTheme, applyTheme, loadTheme, type ThemeId } from './themes';

export const PHOTO_STORE = new InjectionToken<PhotoStore>('photo-store', { providedIn: 'root', factory: () => idbPhotoStore() });

const SAVE_FAILED = "Couldn't save that picture. Try again.";
const clamp = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, Math.round(v)));

/** The background: a theme, or the custom photo with its blur, darkening and accent colours. */
@Injectable({ providedIn: 'root' })
export class Backgrounds {
  private readonly store = inject(PHOTO_STORE);
  private readonly _prefs = signal<BgPrefs>(loadBg());
  readonly prefs = this._prefs.asReadonly();
  private readonly _theme = signal<ThemeId>(loadTheme());
  readonly theme = this._theme.asReadonly();
  private readonly _photoUrl = signal<string | null>(null);
  /** Object URL of the stored photo, or null when there is none. */
  readonly photoUrl = this._photoUrl.asReadonly();
  private accents: { mint: string; sky: string } | null = null;

  /** Startup: the saved theme right away, then the photo once it has loaded from storage. */
  async init(): Promise<void> {
    // with a photo chosen, start in the photo theme (light text, light bar icons) so there's no flash of the plain theme
    if (this._prefs().photo) applyPhotoTheme(null, this._theme());
    else applyTheme(this._theme());
    let blob: Blob | null;
    try { blob = await this.store.get(); } catch {
      // storage hiccup: show the plain theme for this launch only; the saved choice stays so the photo is back next time
      applyTheme(this._theme());
      return;
    }
    if (!blob) {
      if (this._prefs().photo) { this.update({ photo: false }); this.apply(); } // the photo is gone (storage cleared): back to the theme
      return;
    }
    this.setUrl(blob); // show the photo now; its colours follow once worked out
    this.accents = await accentsOf(blob);
    this.apply();
  }

  pickTheme(id: ThemeId): void {
    this._theme.set(id);
    this.update({ photo: false });
    this.apply();
  }

  usePhoto(): void {
    if (!this._photoUrl()) return;
    this.update({ photo: true });
    this.apply();
  }

  /** Resize, store and show a new photo. Throws a message for the user; the background is unchanged then. */
  async addPhoto(file: Blob): Promise<void> {
    const small = await resizePhoto(file);
    const accents = await accentsOf(small);
    try { await this.store.put(small); } catch { throw new Error(SAVE_FAILED); }
    this.accents = accents;
    this.setUrl(small);
    this.update({ photo: true });
    this.apply();
  }

  async removePhoto(): Promise<void> {
    await this.store.clear().catch(() => {});
    this.accents = null;
    this.setUrl(null);
    this.update({ photo: false });
    this.apply();
  }

  setBlur(px: number): void { this.update({ blur: clamp(px, BLUR_RANGE) }); }
  setDarken(pct: number): void { this.update({ darken: clamp(pct, DARKEN_RANGE) }); }
  setPhotoAccents(on: boolean): void { this.update({ photoAccents: on }); this.apply(); }

  /** True when the photo is what's showing (chosen and loaded). */
  photoShown(): boolean { return this._prefs().photo && !!this._photoUrl(); }

  private apply(): void {
    if (this.photoShown()) applyPhotoTheme(this._prefs().photoAccents ? this.accents : null, this._theme());
    else applyTheme(this._theme());
  }

  private update(patch: Partial<BgPrefs>): void {
    const next = { ...this._prefs(), ...patch };
    this._prefs.set(next);
    saveBg(next);
  }

  private setUrl(blob: Blob | null): void {
    const old = this._photoUrl();
    if (old) URL.revokeObjectURL(old);
    this._photoUrl.set(blob ? URL.createObjectURL(blob) : null);
  }
}

async function accentsOf(blob: Blob): Promise<{ mint: string; sky: string } | null> {
  try { return pickAccents(await photoPixels(blob)); } catch { return null; }
}

/** The custom photo behind everything, darkened; nothing when a theme is showing (the theme wash in styles.scss shows instead). */
@Component({
  selector: 'app-backdrop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bg.prefs().photo && bg.photoUrl(); as url) {
      <img [src]="url" alt="" />
      <div class="dim" [style.opacity]="bg.prefs().darken / 100"></div>
    }`,
  styles: `
    :host { position: fixed; inset: 0; z-index: -1; pointer-events: none; }
    img, .dim { position: absolute; inset: 0; width: 100%; height: 100%; }
    img { object-fit: cover; }
    .dim { background: #000; }`,
})
export class Backdrop {
  protected readonly bg = inject(Backgrounds);

  constructor() {
    effect(() => document.documentElement.style.setProperty('--glass-blur', `${this.bg.prefs().blur}px`));
  }
}
