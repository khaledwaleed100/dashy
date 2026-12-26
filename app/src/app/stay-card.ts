import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CONNECTION } from './session';
import { Watch, onResume } from './watch';
import { has } from './features';

const HIDDEN = 'stay-hidden-'; // + the step that was put away

/** Home's offer to keep the laptop connected while Rabtix is not in front: Android puts the app itself to sleep then. */
@Component({
  selector: 'app-stay-card',
  template: `
    @if (step(); as s) {
      <section class="glass" role="status">
        @if (s === 'on') {
          <h2>Stay connected when you leave Rabtix</h2>
          <p>Android puts Rabtix to sleep when you open another app. Turn this on to keep getting files, links and alerts. A quiet notification shows while it works.</p>
          @if (watch.problem()) { <p class="warn">{{ watch.problem() }}</p> }
        } @else {
          <h2>One more step</h2>
          <p>Battery saving can still close Rabtix. Let it run in the background.</p>
        }
        <div class="btns">
          @if (s === 'on') { <button class="btn rip" type="button" [disabled]="watch.busy()" (click)="watch.enable()">Turn on</button> }
          @else { <button class="btn rip" type="button" (click)="watch.openBatterySettings()">Open battery setting</button> }
          <button class="btn ghost rip" type="button" (click)="hide(s)">Not now</button>
        </div>
      </section>
    }`,
  styles: `
    :host { display: block; }
    section { padding: var(--s4); margin-bottom: var(--gap); }
    h2 { margin: 0 0 var(--s2); }
    p { margin: 0 0 var(--s3); color: var(--dim); }
    .btns { display: flex; gap: var(--s2); }`,
})
export class StayCard {
  protected readonly watch = inject(Watch);
  private readonly conn = inject(CONNECTION);
  private readonly hidden = signal<string[]>(['on', 'battery'].filter((s) => { try { return localStorage.getItem(HIDDEN + s) !== null; } catch { return false; } }));
  protected readonly step = computed<'on' | 'battery' | null>(() => {
    const s = this.watch.status();
    if (!s || !has(this.conn, 'watch')) return null;
    const want = s.state === 'off' || s.state === 'stopped' ? 'on' : this.watch.on() && !s.batteryUnrestricted ? 'battery' : null;
    return want && !this.hidden().includes(want) ? want : null;
  });

  constructor() {
    if (!this.watch.supported) return;
    void this.watch.refresh();
    inject(DestroyRef).onDestroy(onResume(() => void this.watch.refresh()));
  }

  protected hide(step: string): void {
    try { localStorage.setItem(HIDDEN + step, '1'); } catch { /* until Rabtix closes */ }
    this.hidden.update((h) => [...h, step]);
  }
}
