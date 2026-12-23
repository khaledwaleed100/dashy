import { DestroyRef, Injectable, InjectionToken, Injector, effect, inject, untracked } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { CONNECTION } from './session';

/** The Java side (LinkPlugin). hold and release answer whether the lock is held. */
export type LinkPlugin = { hold(): Promise<{ held: boolean }>; release(): Promise<{ held: boolean }>; keepScreenOn(o: { on: boolean }): Promise<void> };

// null in a browser. (Wrapped: a plugin proxy must never be returned from a promise.)
export const FAST_LINK_NATIVE = new InjectionToken<{ link: LinkPlugin; app: Pick<typeof App, 'addListener'> } | null>('fast-link-native', {
  providedIn: 'root',
  factory: () => (Capacitor.isNativePlatform() ? { link: registerPlugin<LinkPlugin>('FastLink'), app: App } : null),
});

/** Keeps the phone's Wi-Fi awake while a page that needs a quick link is open, in front and connected. */
@Injectable({ providedIn: 'root' })
export class FastLink {
  private readonly native = inject(FAST_LINK_NATIVE);
  private readonly conn = inject(CONNECTION);
  private readonly injector = inject(Injector);
  private pages = 0; // the next page may open before the last one is gone

  /** Call from a page's constructor. Lets go when the page is destroyed. */
  use(destroyRef: DestroyRef): void {
    const native = this.native;
    if (!native) return;
    this.pages++;
    const sync = () => (this.wanted() ? this.hold() : this.release());
    document.addEventListener('visibilitychange', sync);
    // Android's own questions pause the app (which lets the lock go) without ever hiding the page.
    const resume = native.app.addListener('resume', sync);
    const watch = effect(() => { this.conn.state(); untracked(sync); }, { injector: this.injector });
    destroyRef.onDestroy(() => {
      this.pages--;
      watch.destroy();
      document.removeEventListener('visibilitychange', sync);
      void resume.then((h) => h.remove()).catch(() => {});
      if (this.pages === 0) this.release();
    });
  }

  private wanted(): boolean {
    return this.pages > 0 && document.visibilityState !== 'hidden' && this.conn.state() === 'online';
  }

  // Without the lock the app works as before, so a failure is never shown.
  private hold(): void {
    try {
      // the answer may arrive after the page was left or hidden
      void this.native!.link.hold().then(() => { if (!this.wanted()) this.release(); }).catch(() => {});
    } catch { /* quiet */ }
  }

  private release(): void {
    try { void this.native!.link.release().catch(() => {}); } catch { /* quiet */ }
  }
}
