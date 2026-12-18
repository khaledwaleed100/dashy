import { Component, computed, input } from '@angular/core';

const R1 = 54, R2 = 40;
const len = (v: number, r: number) => (Math.max(0, Math.min(100, v)) / 100) * 2 * Math.PI * r;

@Component({
  selector: 'app-rings',
  template: `
    <div class="wrap">
      <svg viewBox="0 0 120 120" role="img" [attr.aria-label]="'CPU ' + cpu() + ' percent' + (gpu() === null ? '' : ', GPU ' + gpu() + ' percent')">
        <circle class="track" cx="60" cy="60" [attr.r]="r1" />
        <circle class="arc cpu" [class.hot]="cpu() >= 90" cx="60" cy="60" [attr.r]="r1" [style.--d]="d1() + 'px'" [style.--c]="c1 + 'px'" transform="rotate(-90 60 60)" />
        @if (gpu() !== null) {
          <circle class="track" cx="60" cy="60" [attr.r]="r2" />
          <circle class="arc gpu" [class.hot]="gpu()! >= 90" cx="60" cy="60" [attr.r]="r2" [style.--d]="d2() + 'px'" [style.--c]="c2 + 'px'" transform="rotate(-90 60 60)" />
        }
      </svg>
      <div class="mid"><b>{{ word() }}</b><small>{{ note() }}</small></div>
    </div>`,
  styles: `
    :host { display: block; }
    .wrap { position: relative; width: min(72vw, 270px); margin: 0 auto; }
    svg { width: 100%; display: block; overflow: visible; }
    circle { fill: none; stroke-width: 6; stroke-linecap: round; }
    .track { stroke: var(--track); }
    .arc { stroke-dasharray: var(--d) var(--c); transition: stroke-dasharray .8s var(--ease); animation: sweep 1.1s var(--ease) backwards; }
    .cpu { stroke: var(--mint); filter: drop-shadow(0 0 6px var(--mint-glow)); }
    .gpu { stroke: var(--sky); filter: drop-shadow(0 0 6px var(--sky-glow)); }
    .arc.hot { stroke: var(--hot); filter: drop-shadow(0 0 6px var(--hot)); }
    @keyframes sweep { from { stroke-dasharray: 0 var(--c); } }
    .mid { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; gap: var(--s1); }
    b { font: 700 clamp(30px, 9vw, 42px)/1 'Barlow Condensed', sans-serif; }
    small { font-size: 13px; color: var(--dim); }
    @media (prefers-reduced-motion: reduce) { .arc { animation: none; transition: none; } }`,
})
export class Rings {
  cpu = input.required<number>();
  gpu = input<number | null>(null);
  word = input.required<string>();
  note = input.required<string>();
  protected r1 = R1; protected r2 = R2;
  protected c1 = 2 * Math.PI * R1; protected c2 = 2 * Math.PI * R2;
  protected d1 = computed(() => len(this.cpu(), R1));
  protected d2 = computed(() => len(this.gpu() ?? 0, R2));
}
