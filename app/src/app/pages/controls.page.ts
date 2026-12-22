import { Component, effect, inject, signal } from '@angular/core';
import { Fader } from '../fader';
import { HoldButton } from '../hold-button';
import { PageHead } from '../page-head';
import { PowerCard } from '../power-card';
import { PowerState } from '../power-state';
import { Session } from '../session';
import { SoundByApp } from '../sound-by-app';
import { throttle } from '../throttle';

@Component({
  selector: 'app-controls-page',
  imports: [PageHead, Fader, HoldButton, SoundByApp, PowerCard],
  template: `
    <app-page-head section="controls" />
    <section class="glass group">
      <app-fader label="Laptop volume" [value]="volume()" (changed)="setVolume($event)" />
      <button class="btn ghost" [attr.aria-pressed]="muted()" (click)="toggleMute()">{{ muted() ? 'Unmute laptop' : 'Mute laptop' }}</button>
    </section>
    <app-sound-by-app />
    <app-power-card />
    <section class="glass group brightness">
      <app-fader label="Built-in screen brightness" [value]="brightness() ?? 0" [disabled]="brightness() === null" (changed)="setBrightness($event)" />
      <p class="hint">{{ brightness() === null ? "This laptop's screen doesn't allow brightness changes." : "Changes the laptop's own screen. External monitors can't be controlled from here." }}</p>
    </section>
    <section class="glass group">
      <h2>Power</h2>
      <div class="pair3">
        <button class="btn ghost" (click)="confirmed('pc.lock', 'Laptop locked')">Lock</button>
        <app-hold-button class="ghostlike" label="Sleep" (confirmed)="confirmed('pc.sleep', 'Going to sleep')" />
        <app-hold-button class="ghostlike" label="Shut down" (confirmed)="shutdown()" />
      </div>
      @if (shutdownPending()) { <button class="btn cancel" (click)="cancelShutdown()">Cancel shutdown</button> }
      <p class="hint">Hold Sleep or Shut down for one second. Shut down waits 10 seconds, so you can still cancel.</p>
    </section>
    <section class="glass group">
      <h2>Graphics</h2>
      <app-hold-button label="Reset graphics driver" (confirmed)="confirmed('gpu.reset', 'Graphics driver reset sent')" />
      <p class="hint">Hold for one second. The screen flickers briefly while the driver restarts.</p>
    </section>`,
  styles: `
    :host { display: block; }
    .cancel { margin-top: var(--s3); }
    .brightness { margin-top: var(--gap); } /* the cards before it live inside component hosts, so .glass + .glass does not reach it */`,
})
export class ControlsPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly power = inject(PowerState);
  protected readonly shutdownPending = this.power.shutdownPending;
  protected readonly volume = signal(50);
  protected readonly muted = signal(false);
  protected readonly brightness = signal<number | null>(null);
  private readonly sendVolume = throttle((n: number) => this.run('volume.set', { level: n }), 100);
  private readonly sendBrightness = throttle((n: number) => this.run('brightness.set', { level: n }), 100);

  constructor() {
    // Read the real volume/brightness when this page opens and whenever we (re)connect while it is shown.
    effect(() => { if (this.conn.state() === 'online') void this.refresh(); });
  }

  protected setVolume(n: number): void { this.volume.set(n); this.sendVolume(n); }
  protected setBrightness(n: number): void { this.brightness.set(n); this.sendBrightness(n); }

  protected async toggleMute(): Promise<void> {
    const r = await this.run('mute.toggle');
    if (r.ok && typeof r.data === 'boolean') { this.muted.set(r.data); this.session.say(r.data ? 'Muted' : 'Sound on'); }
  }

  // 10 s countdown on the laptop; the Cancel button covers exactly that window
  protected async shutdown(): Promise<void> {
    if (!(await this.run('pc.shutdown')).ok) return;
    this.session.say('Shutting down in 10 seconds');
    this.power.startShutdownWindow();
  }

  protected async cancelShutdown(): Promise<void> {
    if (!(await this.run('pc.cancelShutdown')).ok) return;
    this.power.clearShutdownWindow();
    this.session.say('Shutdown cancelled');
  }

  protected async confirmed(cmd: 'gpu.reset' | 'pc.sleep' | 'pc.lock', done: string): Promise<void> {
    if ((await this.run(cmd)).ok) this.session.say(done);
  }

  private async refresh(): Promise<void> {
    const r = await this.run('controls.get');
    if (!r.ok) return;
    const c = r.data as { volume: number; muted: boolean; brightness: number | null };
    this.volume.set(c.volume); this.muted.set(c.muted); this.brightness.set(c.brightness);
  }

  private run(cmd: string, args?: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown }> {
    return this.session.run(cmd, args);
  }
}
