import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { tick } from './haptics';

const HOLD_MS = 1000;

@Component({
  selector: 'app-hold-button',
  template: `
    <button class="btn" [class.holding]="holding()" [attr.aria-label]="label() + '. Press and hold for one second.'"
      (pointerdown)="start()" (pointerup)="cancel()" (pointerleave)="cancel()" (pointercancel)="cancel()"
      (keydown)="key($event, true)" (keyup)="key($event, false)" (contextmenu)="$event.preventDefault()">
      <span class="fill" [style.--hold]="hold + 'ms'"></span>
      <span class="txt">{{ holding() ? 'Keep holding…' : label() }}</span>
    </button>`,
  styles: `
    :host { display: block; }
    button { position: relative; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; }
    .fill { position: absolute; inset: 0 auto 0 0; width: 0; background: var(--hold-fill, #ffffff33); }
    .holding .fill { width: 100%; transition: width var(--hold) linear; }
    .txt { position: relative; }`,
})
export class HoldButton {
  label = input.required<string>();
  confirmed = output<void>();
  protected holding = signal(false);
  protected hold = HOLD_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() { inject(DestroyRef).onDestroy(() => this.cancel()); }

  protected start(): void {
    if (this.timer) return;
    this.holding.set(true);
    navigator.vibrate?.(10);
    this.timer = setTimeout(() => { this.cancel(); tick(); this.confirmed.emit(); }, HOLD_MS);
  }

  protected cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.holding.set(false);
  }

  protected key(e: KeyboardEvent, down: boolean): void {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    down ? this.start() : this.cancel();
  }
}
