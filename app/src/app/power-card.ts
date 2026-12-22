import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { describeUntil, lengthFor } from './power-util';
import type { PowerInfo, PowerMode } from './protocol';
import { Session } from './session';

type Minutes = 60 | 120 | 0;

@Component({
  selector: 'app-power-card',
  template: `
    @if (info(); as i) {
      <section class="glass group">
        <h2>Keep awake</h2>
        <button class="switch" role="switch" [attr.aria-checked]="i.keepAwake" [disabled]="pending()" (click)="toggle(i)">
          <span>Keep awake</span><i class="knob" aria-hidden="true"></i>
        </button>
        @if (i.keepAwake) {
          <div class="seg" role="radiogroup" aria-label="Keep awake for">
            @for (o of lengths; track o.id) {
              <button class="chip" role="radio" [attr.aria-checked]="length() === o.id" [class.on]="length() === o.id" [disabled]="pending()" (click)="setLength(i, o.id)">{{ o.label }}</button>
            }
          </div>
          <button class="switch" role="switch" [attr.aria-checked]="i.screen" [disabled]="pending()" (click)="toggleScreen(i)">
            <span>Keep screen on</span><i class="knob" aria-hidden="true"></i>
          </button>
          <p class="hint" role="status">{{ line() }}</p>
        }
        <p class="hint">Closing the lid still puts the laptop to sleep.</p>
        @if (i.mode !== null) {
          <h2 class="sub">Power mode</h2>
          <div class="seg" role="radiogroup" aria-label="Power mode">
            @for (o of modes; track o.id) {
              <button class="chip" role="radio" [attr.aria-checked]="i.mode === o.id" [class.on]="i.mode === o.id" [disabled]="pending()" (click)="setMode(o.id)">{{ o.label }}</button>
            }
          </div>
        }
      </section>
    }`,
  styles: `
    :host { display: block; }
    section { margin-top: var(--gap); }
    .sub { margin-top: var(--s3); }
    .seg { display: flex; gap: var(--s2); }
    .chip { flex: 1; min-height: var(--tap); padding: 0 var(--s2); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer; transition: background .2s var(--ease), border-color .2s var(--ease);
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:disabled { opacity: .6; }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    @media (prefers-reduced-motion: reduce) { .chip { transition: none; } }`,
})
export class PowerCard {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly info = signal<PowerInfo | null>(null);
  protected readonly length = signal<Minutes>(0);
  protected readonly pending = signal(false);
  protected readonly line = computed(() => { const i = this.info(); return i ? describeUntil(i, new Date()) : ''; });
  protected readonly lengths: { id: Minutes; label: string }[] = [{ id: 60, label: '1 hour' }, { id: 120, label: '2 hours' }, { id: 0, label: 'Until I turn it off' }];
  protected readonly modes: { id: PowerMode; label: string }[] = [{ id: 'efficiency', label: 'Best power efficiency' }, { id: 'balanced', label: 'Balanced' }, { id: 'performance', label: 'Best performance' }];

  private recheck: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => { if (this.conn.state() === 'online') void this.read(); });
    inject(DestroyRef).onDestroy(() => this.clearRecheck());
  }

  /** Just after the deadline; if the laptop's clock puts it already in the past while still held, back off instead of polling every second. */
  private recheckDelay(until: number): number {
    const left = until - Date.now();
    return left > 0 ? Math.min(left + 1000, 2_000_000_000) : 15_000;
  }

  private clearRecheck(): void { if (this.recheck !== null) clearTimeout(this.recheck); this.recheck = null; }

  private async read(): Promise<void> {
    try { this.take(await this.conn.send('power.get')); } catch { /* quiet: keep what is shown */ }
  }

  private take(v: unknown): boolean {
    const p = v as Partial<PowerInfo> | null;
    if (!p || typeof p !== 'object' || typeof p.keepAwake !== 'boolean') return false;
    // One re-read just after the deadline, so a card left open never offers controls for a hold that has already ended.
    this.clearRecheck();
    if (p.keepAwake && typeof p.until === 'number') this.recheck = setTimeout(() => { this.recheck = null; void this.read(); }, this.recheckDelay(p.until));
    if (p.keepAwake) this.length.set(lengthFor(typeof p.until === 'number' ? p.until : null, Date.now(), this.length()));
    this.info.set({ keepAwake: p.keepAwake, screen: p.screen === true, until: typeof p.until === 'number' ? p.until : null, mode: p.mode ?? null });
    return true;
  }

  /** Send a change, then follow what the laptop reports (the reply if usable, always a fresh read). */
  private async change(cmd: string, args: Record<string, unknown>): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    try {
      const res = await this.session.run(cmd, args);
      if (res.ok) this.take(res.data);
      await this.read();
    } finally { this.pending.set(false); }
  }

  protected toggle(i: PowerInfo): Promise<void> {
    return this.change('power.keepAwake', i.keepAwake ? { on: false } : { on: true, screen: false, minutes: this.length() });
  }
  protected setLength(i: PowerInfo, m: Minutes): Promise<void> {
    this.length.set(m);
    return this.change('power.keepAwake', { on: true, minutes: m, screen: i.screen });
  }
  protected toggleScreen(i: PowerInfo): Promise<void> {
    return this.change('power.keepAwake', { on: true, screen: !i.screen });
  }
  protected setMode(mode: PowerMode): Promise<void> {
    return this.change('power.mode', { mode });
  }
}
