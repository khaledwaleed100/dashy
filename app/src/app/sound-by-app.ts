import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Fader } from './fader';
import { mergeMixer, type LocalMix } from './mixer-util';
import type { MixerApp } from './protocol';
import { Session } from './session';
import { throttle } from './throttle';

@Component({
  selector: 'app-sound-by-app',
  imports: [Fader],
  template: `
    @if (!hidden()) {
      <section class="glass group">
        <h2>Sound by app</h2>
        @for (r of shown(); track r.app) {
          <div class="row" [class.idle]="!r.active" (pointerdown)="press(r)" (pointerup)="release(r)" (pointercancel)="release(r)" (lostpointercapture)="release(r)">
            <app-fader class="f" [label]="r.name" [value]="r.volume" (changed)="move(r, $event)" />
            <button class="mute" [attr.aria-pressed]="r.muted" [disabled]="muting.has(r.app)" [attr.aria-label]="(r.muted ? 'Unmute ' : 'Mute ') + r.name" (click)="mute(r)">{{ r.muted ? 'Unmute' : 'Mute' }}</button>
          </div>
        } @empty {
          <p class="hint" role="status">{{ loaded() ? 'Nothing is making sound right now.' : 'Looking for programs…' }}</p>
        }
      </section>
    }`,
  styles: `
    :host { display: block; }
    section { margin-top: var(--gap); }
    .row { display: grid; grid-template-columns: 1fr auto; gap: var(--s3); align-items: end; transition: opacity .2s var(--ease); }
    .row.idle { opacity: .55; }
    .mute { min-width: 84px; min-height: var(--tap); padding: 0 var(--s3); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &[aria-pressed='true'] { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    @media (prefers-reduced-motion: reduce) { .row { transition: none; } }`,
})
export class SoundByApp {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly rows = signal<MixerApp[]>([]);
  protected readonly loaded = signal(false);
  protected readonly hidden = signal(false);
  // While a finger is on any row the order is frozen, so a program starting or stopping cannot move the slider being dragged.
  private readonly frozen = signal<string[] | null>(null);
  protected readonly shown = computed(() => {
    const byActive = [...this.rows()].sort((a, b) => Number(b.active) - Number(a.active));
    const f = this.frozen();
    if (!f) return byActive;
    const pos = (app: string) => { const i = f.indexOf(app); return i < 0 ? f.length : i; }; // new programs go last
    return byActive.sort((a, b) => pos(a.app) - pos(b.app));
  });
  protected readonly muting = new Set<string>(); // programs with a mute request in flight
  private readonly local = new Map<string, LocalMix>(); // program -> its last local change
  private readonly senders = new Map<string, (n: number) => void>();
  private busy = false;
  private again = false;

  constructor() {
    // Poll every 2 s while online and shown; stop for the visit once the laptop says it can't (null).
    effect((onCleanup) => {
      if (this.conn.state() !== 'online' || this.hidden()) return;
      void this.refresh();
      const id = setInterval(() => void this.refresh(), 2000);
      onCleanup(() => clearInterval(id));
    });
    // Fail-safe: a release that happens outside the row (or whose event is missed) must not leave a row held for ever.
    const up = () => this.releaseAll();
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); });
  }

  private async refresh(force = false): Promise<void> {
    if (this.busy) { if (force) this.again = true; return; }
    this.busy = true;
    try {
      const list = await this.conn.send('mixer.list');
      if (list === null) { this.hidden.set(true); return; }
      if (Array.isArray(list)) {
        this.rows.set(mergeMixer(list as MixerApp[], this.local, Date.now()));
        this.loaded.set(true);
      }
    } catch { /* quiet: keep the last rows */ } finally {
      this.busy = false;
      if (this.again) { this.again = false; void this.refresh(); }
    }
  }

  protected move(r: MixerApp, level: number): void {
    this.local.set(r.app, { at: Date.now(), volume: level, held: this.local.get(r.app)?.held });
    this.rows.update((all) => all.map((x) => (x.app === r.app ? { ...x, volume: level } : x)));
    let send = this.senders.get(r.app);
    if (!send) {
      send = throttle(async (n: number) => {
        if (!(await this.session.run('mixer.set', { app: r.app, level: n })).ok) { this.local.delete(r.app); void this.refresh(true); }
      }, 100);
      this.senders.set(r.app, send);
    }
    send(level);
  }

  protected press(r: MixerApp): void {
    const l = this.local.get(r.app);
    this.local.set(r.app, { at: l?.at ?? Date.now(), volume: l?.volume ?? r.volume, held: true });
    if (this.frozen() === null) this.frozen.set(this.shown().map((x) => x.app));
  }

  protected release(r: MixerApp): void {
    const l = this.local.get(r.app);
    if (l?.held) this.local.set(r.app, { at: Date.now(), volume: l.volume }); // the hold-off starts now
    this.unfreezeIfFree();
  }

  private releaseAll(): void {
    for (const [app, l] of this.local) if (l.held) this.local.set(app, { at: Date.now(), volume: l.volume });
    this.unfreezeIfFree();
  }

  private unfreezeIfFree(): void {
    if (this.frozen() !== null && ![...this.local.values()].some((l) => l.held)) this.frozen.set(null);
  }

  protected async mute(r: MixerApp): Promise<void> {
    if (this.muting.has(r.app)) return;
    this.muting.add(r.app);
    const res = await this.session.run('mixer.mute', { app: r.app });
    this.muting.delete(r.app);
    if (res.ok && typeof res.data === 'boolean') {
      const muted = res.data;
      this.rows.update((all) => all.map((x) => (x.app === r.app ? { ...x, muted } : x)));
    } else if (!res.ok) void this.refresh(true);
  }
}
