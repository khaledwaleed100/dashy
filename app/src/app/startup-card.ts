import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import type { StartupInfo } from './protocol';
import { Session } from './session';
import { onResume } from './watch';
import { AWAY_HOME_ONLY, has, lacks, isAway } from './features';

const WAIT = 14_000; // the laptop gives itself 12 s: its own message should arrive first

@Component({
  selector: 'app-startup-card',
  template: `
    @if (info()?.supported !== false) {
      <section class="glass group">
        <h2>Laptop</h2>
        @if (info(); as i) {
          <button class="switch" role="switch" [attr.aria-checked]="i.on" [disabled]="pending()" (click)="toggle(i)">
            <span>Start Rabtix with Windows</span><i class="knob" aria-hidden="true"></i>
          </button>
          <p class="hint" role="status">{{ i.other ? 'Another Rabtix folder starts with Windows. Turn this on to use this one instead.' : 'It starts minimised and opens no browser page.' }}</p>
        } @else if (away()) {
          <p class="hint">{{ homeOnly }}</p>
        } @else if (old()) {
          <p class="hint">Update Rabtix on your laptop to use this.</p>
        } @else if (session.conn.state() !== 'online') {
          <p class="hint">Can't reach your laptop.</p>
        } @else if (failed()) {
          <p class="hint">Couldn't check this on your laptop.</p>
          <button class="btn ghost small rip" (click)="read()">Try again</button>
        } @else {
          <p class="hint">Checking your laptop…</p>
        }
      </section>
    }`,
  styles: `
    :host { display: block; }
    .hint { margin: 0; }`,
})
export class StartupCard {
  protected readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly info = signal<StartupInfo | null>(null);
  protected readonly pending = signal(false);
  protected readonly failed = signal(false);
  protected readonly homeOnly = AWAY_HOME_ONLY;
  protected readonly away = computed(() => this.conn.state() === 'online' && isAway(this.conn));
  // the same release brought alerts and this, and only alerts is listed
  protected readonly old = computed(() => this.conn.state() === 'online' && lacks(this.conn, 'alerts'));
  private readonly ready = computed(() => this.conn.state() === 'online' && has(this.conn, 'alerts'));
  private generation = 0; // a reply for an earlier laptop or connection is dropped

  constructor() {
    effect(() => {
      this.session.pairingId();
      this.ready();
      untracked(() => {
        this.generation++;
        this.info.set(null);
        this.pending.set(false);
        this.failed.set(false);
        void this.read();
      });
    });
    inject(DestroyRef).onDestroy(onResume(() => { if (!this.pending()) void this.read(); }));
  }

  protected async read(): Promise<void> {
    if (!this.ready()) return;
    const mine = this.generation;
    this.failed.set(false);
    try {
      const r = await this.conn.send('startup.get', undefined, WAIT);
      if (mine === this.generation && !this.take(r)) this.failed.set(true);
    } catch {
      if (mine === this.generation && !this.info()) this.failed.set(true);
    }
  }

  private take(v: unknown): boolean {
    const r = v as Partial<StartupInfo> | null;
    if (!r || typeof r.supported !== 'boolean' || typeof r.on !== 'boolean') return false;
    this.info.set({ supported: r.supported, on: r.on, other: r.other === true });
    return true;
  }

  protected async toggle(i: StartupInfo): Promise<void> {
    if (this.pending()) return;
    const mine = this.generation;
    this.pending.set(true);
    try {
      const r = await this.conn.send('startup.set', { on: !i.on }, WAIT);
      if (mine === this.generation) this.take(r);
    } catch (e) {
      if (mine !== this.generation) return;
      this.session.say((e as Error).message, true);
      await this.read();
    } finally {
      if (mine === this.generation) this.pending.set(false);
    }
  }
}
