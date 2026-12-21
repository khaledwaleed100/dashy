import { Component, computed, input, output } from '@angular/core';

@Component({
  selector: 'app-fader',
  template: `
    <label>
      <span class="head"><span>{{ label() }}</span><b>{{ disabled() ? '—' : (text() ?? value() + '%') }}</b></span>
      <input type="range" min="0" [max]="max()" step="1" [value]="value()" [disabled]="disabled()" [style.--pct]="pct()"
        (input)="moved($event)" />
    </label>`,
  styles: `
    :host { display: block; }
    .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: var(--s3); color: var(--dim); font-size: 15px; }
    b { font: 500 22px/1 'Barlow Condensed', sans-serif; color: var(--text); }
    input { -webkit-appearance: none; appearance: none; width: 100%; height: var(--tap); margin: 0; background: transparent; cursor: pointer; touch-action: pan-y; }
    input:disabled { opacity: .35; cursor: not-allowed; }
    input::-webkit-slider-runnable-track { height: 10px; border-radius: 10px;
      background: linear-gradient(90deg, var(--mint), var(--sky)) 0 / calc(var(--pct) * 1%) 100% no-repeat, var(--track); }
    input::-webkit-slider-thumb { -webkit-appearance: none; width: 28px; height: 28px; margin-top: -9px; border-radius: 50%; background: #fff;
      border: 0; box-shadow: 0 0 0 4px var(--ink), 0 2px 10px var(--shadow), 0 0 12px var(--mint-glow); transition: transform .15s var(--ease); }
    input:active::-webkit-slider-thumb { transform: scale(1.15); }
    input:focus-visible { outline: 2px solid var(--mint); outline-offset: 4px; border-radius: 8px; }
    input::-moz-range-track { height: 10px; border-radius: 10px; background: var(--track); }
    input::-moz-range-progress { height: 10px; border-radius: 10px; background: var(--mint); }
    input::-moz-range-thumb { width: 28px; height: 28px; border: 0; border-radius: 50%; background: #fff; box-shadow: 0 0 14px var(--mint-glow); }`,
})
export class Fader {
  label = input.required<string>();
  value = input.required<number>();
  disabled = input(false);
  max = input(100);
  text = input<string | null>(null); // replaces the "62%" readout, e.g. "1:23 / 4:10"
  protected pct = computed(() => (this.max() > 0 ? Math.min(100, (this.value() / this.max()) * 100) : 0));
  changed = output<number>();
  protected moved(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    navigator.vibrate?.(4);
    this.changed.emit(v);
  }
}
