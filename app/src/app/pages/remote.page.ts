import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { PageHead } from '../page-head';
import { PresentationTimer, formatTimer } from '../presentation-timer';
import { Session } from '../session';

@Component({
  selector: 'app-remote-page',
  imports: [PageHead],
  template: `
    <app-page-head section="remote" />
    <div class="pair">
      <button class="btn nav" data-act="prev" aria-label="Previous slide" (click)="press('Left')">Previous</button>
      <button class="btn nav" data-act="next" aria-label="Next slide" (click)="press('Right')">Next</button>
    </div>
    <section class="glass timer" aria-label="Timer">
      <b class="time" role="timer">{{ shown() }}</b>
      <button class="btn" data-act="timer" (click)="toggleTimer()">{{ timer.running() ? 'Pause' : 'Start' }}</button>
      <button class="btn ghost" data-act="reset" (click)="timer.reset()">Reset</button>
    </section>
    <div class="row two">
      <button class="btn" data-act="start" (click)="press('F5')">Start show</button>
      <button class="btn" data-act="start-browser" aria-label="Start show in the browser (Ctrl+F5)" (click)="press('F5', ['ctrl'])">Start in browser</button>
    </div>
    <div class="row two">
      <button class="btn sw" data-act="black" role="switch" [attr.aria-checked]="black()" [class.on]="black()" (click)="toggleBlack()">Black screen</button>
      <button class="btn ghost" data-act="end" (click)="press('Esc')">End show</button>
    </div>
    <p class="hint">Click the slide window on the laptop first if nothing happens.</p>`,
  styles: `
    :host { display: block; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); }
    .nav { min-height: max(25dvh, 48px); font: 700 22px Barlow, sans-serif; touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .timer { display: grid; grid-template-columns: 1fr auto auto; gap: var(--s2); align-items: center; padding: var(--s3); margin-top: var(--s2); }
    .time { font: 700 32px Barlow, sans-serif; font-variant-numeric: tabular-nums; }
    .row { margin-top: var(--s2); }
    .row.two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); }
    .btn { touch-action: manipulation; }
    .sw { &.on { background: var(--glass-strong); border-color: var(--mint); } }
    .btn:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }`,
})
export class RemotePage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly timer = inject(PresentationTimer);
  protected readonly black = signal(false);
  private blackSeq = 0;
  protected shown = () => formatTimer(this.timer.elapsed());

  constructor() {
    const onVis = () => { if (document.visibilityState === 'hidden') this.release(); };
    document.addEventListener('visibilitychange', onVis);
    inject(DestroyRef).onDestroy(() => { document.removeEventListener('visibilitychange', onVis); this.release(); });
    // offline: let go of everything; online again (also after a drop the laptop has not noticed yet): the laptop is told to let go of everything
    effect(() => { this.conn.state(); untracked(() => this.release()); });
  }

  private release(): void {
    try { void Promise.resolve(this.conn.send('input.release')).catch(() => {}); } catch { /* best effort, never a toast */ }
  }

  protected press(key: string, mods?: string[]): Promise<boolean> {
    return this.session.run('input.key', mods ? { key, mods } : { key }).then((r) => r.ok);
  }

  protected async toggleBlack(): Promise<void> {
    const prev = this.black();
    const mine = ++this.blackSeq;
    this.black.set(!prev);
    if (!(await this.press('b')) && mine === this.blackSeq) this.black.set(prev); // a newer tap owns the state
  }

  protected toggleTimer(): void { if (this.timer.running()) this.timer.pause(); else this.timer.start(); }
}
