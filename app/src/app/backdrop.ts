import { ChangeDetectionStrategy, Component, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { dimFor, pickAccents } from './accent';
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
  /** What is drawn behind the app: the blurred copy, or the photo itself (blur 0, or no copy could be made). */
  readonly backdropUrl = computed(() => this.copyUrl() ?? this._photoUrl());
  private readonly needed = signal(0);
  /** Black over the photo (0 to 1): the owner's choice, and never less than its bright parts need for readable text. */
  readonly dim = computed(() => Math.max(this._prefs().darken / 100, this.needed()));
  private readonly blur = inject(BLUR_PHOTO);
  private photo: Blob | null = null;
  private drawn: number | null = null; // the blur of what is drawn now; null: nothing worked out yet
  private job = 0; // only the latest blur may be shown or stored
  private accents: { mint: string; sky: string } | null = null;

  /** Startup: the saved theme right away, then the photo once it has loaded from storage. */
  async init(): Promise<void> {
    // with a photo chosen, start in the photo theme (light text, light bar icons) so there's no flash of the plain theme
    if (this._prefs().photo) applyPhotoTheme(null, this._theme());
    else applyTheme(this._theme());
    let blob: Blob | null, copy: BlurredPhoto | null = null;
    try {
      blob = await this.store.get();
      if (blob && this._prefs().blur > 0) copy = await this.store.blurred();
    } catch {
      // storage hiccup: show the plain theme for this launch only; the saved choice stays so the photo is back next time
      applyTheme(this._theme());
      return;
    }
    if (!blob) {
      if (this._prefs().photo) { this.update({ photo: false }); this.apply(); } // the photo is gone (storage cleared): back to the theme
      return;
    }
    // show the photo now; its colours, and a copy if there is none for this blur, follow once worked out
    if (copy?.px === this._prefs().blur) this.show(copy.blob, copy.px, copy.dim);
    this.photo = blob;
    this.setUrl(blob);
    const copied = this._prefs().photo ? this.blurReleased() : null; // a photo that isn't showing gets its copy when it is
    this.accents = await accentsOf(blob);
    this.apply();
    await copied;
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
    void this.blurReleased();
  }

  /** Resize, store and show a new photo. Throws a message for the user; the background is unchanged then. */
  async addPhoto(file: Blob): Promise<void> {
    const small = await resizePhoto(file);
    const accents = await accentsOf(small);
    this.job++; // a copy of the old photo still being made must not land on the new one
    try { await this.store.put(small); } catch { void this.blurReleased(); throw new Error(SAVE_FAILED); }
    this.accents = accents;
    this.photo = small;
    this.drawn = null;
    await this.blurReleased(); // the old picture stays up until the new one is ready
    this.setUrl(small);
    this.update({ photo: true });
    this.apply();
  }

  async removePhoto(): Promise<void> {
    this.job++;
    this.photo = null;
    await this.store.clear().catch(() => {});
    this.accents = null;
    this.show(null, null, 0);
    this.setUrl(null);
    this.update({ photo: false });
    this.apply();
  }

  /** While the slider moves: only the number. The copy is made on release (blurReleased). */
  setBlur(px: number): void { this.update({ blur: clamp(px, BLUR_RANGE) }); }

  /** Makes, shows and stores the copy for the chosen blur, unless that is what's drawn. A failure shows the plain photo. */
  async blurReleased(): Promise<void> {
    const photo = this.photo, px = this._prefs().blur, id = ++this.job;
    if (!photo || px === this.drawn) return;
    const copy = px > 0 ? await this.blur(photo, px).catch(() => null) : null;
    const dim = await dimOf(copy ?? photo);
    if (id !== this.job) return;
    this.show(copy, px, dim);
    if (copy) await this.store.putBlurred({ blob: copy, px, dim }).catch(() => {}); // not stored: made again at the next start
  }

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

  private show(copy: Blob | null, px: number | null, dim: number): void {
    const old = this.copyUrl();
    this.copyUrl.set(copy ? URL.createObjectURL(copy) : null);
    if (old) URL.revokeObjectURL(old);
    this.drawn = px;
    this.needed.set(dim);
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

async function dimOf(blob: Blob): Promise<number> {
  try { return dimFor(await photoPixels(blob)); } catch { return 0; }
}

/** The custom photo behind everything, darkened; nothing when a theme is showing (the theme wash in styles.scss shows instead). */
@Component({
  selector: 'app-backdrop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bg.prefs().photo && bg.backdropUrl(); as url) {
      <img [src]="url" alt="" />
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
