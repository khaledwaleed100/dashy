import { Component, computed, input } from '@angular/core';

const R = 52, C = 2 * Math.PI * R;

@Component({
  selector: 'app-gauge',
  template: `
    <svg viewBox="0 0 120 120" role="img" [attr.aria-label]="label() + ' ' + value() + ' percent'">
      <circle class="track" cx="60" cy="60" [attr.r]="r" />
      <circle class="arc" [class.hot]="value() >= 85" cx="60" cy="60" [attr.r]="r"
        [attr.stroke-dasharray]="dash()" transform="rotate(-90 60 60)" />
      <text x="60" y="62" class="num">{{ value() }}<tspan class="unit">%</tspan></text>
      <text x="60" y="82" class="lbl">{{ label() }}</text>
    </svg>`,
  styles: `
    :host { display: block; }
    svg { width: 100%; display: block; overflow: visible; }
    circle { fill: none; stroke-width: 9; }
    .track { stroke: #1d1a00; }
    .arc { stroke: var(--yellow); stroke-linecap: round; filter: drop-shadow(0 0 5px var(--yellow)); transition: stroke-dasharray .6s ease; }
    .arc.hot { stroke: var(--hot); filter: drop-shadow(0 0 6px var(--hot)); }
    text { text-anchor: middle; fill: var(--text); }
    .num { font-size: 28px; font-weight: 700; }
    .unit { font-size: 13px; fill: var(--dim); }
    .lbl { font-size: 10px; letter-spacing: .15em; fill: var(--yellow); }`,
})
export class Gauge {
  value = input.required<number>();
  label = input.required<string>();
  protected r = R;
  protected dash = computed(() => `${(Math.max(0, Math.min(100, this.value())) / 100) * C} ${C}`);
}
