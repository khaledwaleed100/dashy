import { ChangeDetectionStrategy, Component, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { LIGHTEST, pickAccents } from './accent';
import { BLUR_RANGE, DARKEN_RANGE, loadBg, saveBg, type BgPrefs } from './bg-prefs';
import { BLUR_PHOTO } from './blur-photo';
import { photoPixels, resizePhoto } from './photo';
import { idbPhotoStore, type BlurredPhoto, type PhotoStore } from './photo-store';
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
  private readonly copyUrl = signal<string | null>(null);
  /** What is drawn behind the app: the blurred and shaded copy, or the photo itself while there is none. */
  readonly backdropUrl = computed(() => this.copyUrl() ?? this._photoUrl());
  /** Settings the copy on screen was made with; null: no copy. */
  private readonly drawn = signal<{ px: number; darken: number } | null>(null);
  /** Black over the picture (0 to 1): what Darken adds to the copy while it moves, or enough for text over any plain photo. */
  readonly dim = computed(() => {
    const now = this._prefs().darken / 100, made = this.drawn();
    const d = made ? 1 - (1 - now) / (1 - made.darken / 100) : Math.max(now, 1 - LIGHTEST);
    return Math.max(0, Math.round(d * 100) / 100);
  });
  private readonly blur = inject(BLUR_PHOTO);
  private photo: Blob | null = null;
  private job = 0; // only the latest copy may be shown or stored
  private remade = false; // an unreadable copy is made again once
  private themePicks = 0;
  private last: Promise<unknown> = Promise.resolve(); // loading, adding and removing run one after the other
  private accents: { mint: string; sky: string } | null = null;

  /** Startup: the saved theme right away, then the photo once it has loaded from storage. */
  init(): Promise<void> {
    // with a photo chosen, start in the photo theme (light text, light bar icons) so there's no flash of the plain theme
    if (this._prefs().photo) applyPhotoTheme(null, this._theme());
    else applyTheme(this._theme());
    const run = this.load();
    this.last = run.catch(() => {});
    return run;
  }

  private async load(): Promise<void> {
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
    const copy = await this.store.blurred().catch(() => null); // only a cache: made again when it can't be read
    if (copy) this.show(copy); // made for other settings: replaced below
    this.photo = blob;
    this.setUrl(blob);
    const copied = this._prefs().photo ? this.sliderReleased() : null; // a photo that isn't showing gets its copy when it is
    this.accents = await accentsOf(blob);
    this.apply();
    await copied;
  }

  pickTheme(id: ThemeId): void {
    this.themePicks++;
    this._theme.set(id);
    this.update({ photo: false });
    this.apply();
  }

  usePhoto(): void {
    if (!this._photoUrl()) return;
    this.update({ photo: true });
    this.apply();
    void this.sliderReleased();
  }

  /** Resize, store and show a new photo. Throws a message for the user; the background is unchanged then. */
  addPhoto(file: Blob): Promise<void> {
    const picks = this.themePicks;
    return this.inTurn(async () => {
      const small = await resizePhoto(file);
      const accents = await accentsOf(small), copy = await this.copyOf(small), old = this.photo;
      this.job++; this.photo = null; // no copy of the old photo may be stored from here on
      try { await this.store.put(small); } catch { this.photo = old; void this.sliderReleased(); throw new Error(SAVE_FAILED); }
      this.accents = accents;
      this.photo = small;
      this.show(copy);
      this.setUrl(small);
      if (picks === this.themePicks) this.update({ photo: true }); // a theme tapped meanwhile stays
      this.apply();
      if (copy) await this.store.putBlurred(copy).catch(() => {});
      if (copy) await this.sliderReleased(); // the sliders may have moved meanwhile
    });
  }

  removePhoto(): Promise<void> {
    return this.inTurn(async () => {
      this.job++;
      this.photo = null;
      await this.store.clear().catch(() => {});
      this.accents = null;
      this.show(null);
      this.setUrl(null);
      this.update({ photo: false });
      this.apply();
    });
  }

  /** While a slider moves: only the number (and `dim`). The copy is made on release. */
  setBlur(px: number): void { this.update({ blur: clamp(px, BLUR_RANGE) }); }
  setDarken(pct: number): void { this.update({ darken: clamp(pct, DARKEN_RANGE) }); }

  /** Makes, shows and stores the copy for the chosen blur and darkening, unless it's what is drawn. A failure shows the plain photo. */
  async sliderReleased(): Promise<void> {
    const photo = this.photo, p = this._prefs(), made = this.drawn(), id = ++this.job;
    if (!photo || (made?.px === p.blur && made.darken === p.darken)) return;
    const copy = await this.copyOf(photo);
    if (id !== this.job) return;
    this.show(copy);
    if (copy) await this.store.putBlurred(copy).catch(() => {}); // not stored: made again at the next start
  }

  /** The picture on screen could not be drawn: a damaged copy is made again, once; then the photo itself shows. */
  async unreadable(): Promise<void> {
    if (!this.copyUrl()) return;
    this.show(null);
    if (this.remade) return;
    this.remade = true;
    await this.sliderReleased();
  }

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

  private inTurn(f: () => Promise<void>): Promise<void> {
    const run = this.last.then(f);
    this.last = run.catch(() => {});
    return run;
  }

  private async copyOf(photo: Blob): Promise<BlurredPhoto | null> {
    const { blur: px, darken } = this._prefs();
    return this.blur(photo, px, darken).then((blob) => ({ blob, px, darken }), () => null);
  }

  private show(copy: BlurredPhoto | null): void {
    const old = this.copyUrl();
    this.copyUrl.set(copy ? URL.createObjectURL(copy.blob) : null);
    if (old) URL.revokeObjectURL(old);
    this.drawn.set(copy);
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
    @if (bg.prefs().photo && bg.backdropUrl(); as url) {
      <img [src]="url" alt="" (error)="bg.unreadable()" />
      <div class="dim" [style.opacity]="bg.dim()"></div>
    }`,
  styles: `
    :host { position: fixed; inset: 0; z-index: -1; pointer-events: none; will-change: transform; } /* a layer of its own: scrolling never redraws it */
    img, .dim { position: absolute; inset: 0; width: 100%; height: 100%; }
    img { object-fit: cover; }
    .dim { background: #000; }`,
})
export class Backdrop {
  protected readonly bg = inject(Backgrounds);
}
