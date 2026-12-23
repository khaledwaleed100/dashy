import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { FAST_LINK_NATIVE } from '../fast-link';
import { PageHead } from '../page-head';
import { Session } from '../session';

// The route and the file keep the old name "remote"; the owner reads "Slides".
@Component({
  selector: 'app-remote-page',
  imports: [PageHead],
  template: `
    <app-page-head section="remote" />
    <div class="keys">
      <button class="btn nav" data-act="next" aria-label="Next slide" (click)="press('Right')">Next</button>
      <button class="btn ghost nav" data-act="prev" aria-label="Previous slide" (click)="press('Left')">Previous</button>
      <button class="btn sw" data-act="black" role="switch" [attr.aria-checked]="black()" [class.on]="black()" [class.ghost]="!black()" (click)="toggleBlack()">Black screen</button>
    </div>
    <p class="hint">Click the slide window on the laptop first if nothing happens.</p>`,
  styles: `
    :host { display: block; }
    .keys { display: grid; gap: var(--s3); }
    .keys .btn { margin: 0; }
    .nav { min-height: max(25dvh, 48px); font: 700 22px Barlow, sans-serif; }
    .btn { touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .btn:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }`,
})
export class RemotePage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly native = inject(FAST_LINK_NATIVE); // null in a browser
  protected readonly black = signal(false);
  private blackSeq = 0;
  private lock: WakeLockSentinel | null = null;
  private gone = false;

  constructor() {
    const onVis = () => {
      if (document.visibilityState === 'hidden') { this.release(); this.screenOn(false); } else void this.keepAwake();
    };
    document.addEventListener('visibilitychange', onVis);
    const resume = this.native?.app.addListener('resume', () => this.screenOn(true)); // a pause clears it without hiding the page
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      document.removeEventListener('visibilitychange', onVis);
      this.release();
      this.screenOn(false);
      void resume?.then((h) => h.remove()).catch(() => {});
      if (this.lock) this.letSleep(this.lock);
    });
    // offline: let go of everything; online again (also after a drop the laptop has not noticed yet): the laptop is told to let go of everything
    effect(() => { this.conn.state(); untracked(() => this.release()); });
    void this.keepAwake();
  }

  /** Stops the phone's screen turning off mid-talk. The phone drops the lock when hidden, so this is asked again on return. */
  private async keepAwake(): Promise<void> {
    this.screenOn(true); // Android's WebView may refuse the web lock below
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (!lock) return;
      if (this.gone || (this.lock && !this.lock.released)) this.letSleep(lock); // left meanwhile, or already held
      else this.lock = lock;
    } catch { /* refused: the screen follows the phone's own setting */ }
  }

  private screenOn(on: boolean): void {
    try { void this.native?.link.keepScreenOn({ on }).catch(() => {}); } catch { /* an older app: the web lock is all there is */ }
  }

  private letSleep(lock: WakeLockSentinel): void {
    void lock.release().catch(() => {});
  }

  private release(): void {
    try { void Promise.resolve(this.conn.send('input.release')).catch(() => {}); } catch { /* best effort, never a toast */ }
  }

  protected press(key: string): Promise<boolean> {
    return this.session.run('input.key', { key }).then((r) => r.ok);
  }

  protected async toggleBlack(): Promise<void> {
    const prev = this.black();
    const mine = ++this.blackSeq;
    this.black.set(!prev);
    if (!(await this.press('b')) && mine === this.blackSeq) this.black.set(prev); // a newer tap owns the state
  }
}
