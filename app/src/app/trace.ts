import { Component, computed, input } from '@angular/core';

const pts = (v: number[], max: number) =>
  v.map((y, i) => `${v.length > 1 ? (i / (v.length - 1)) * 120 : 0},${37 - (Math.min(y, max) / max) * 34}`).join(' ');

@Component({
  selector: 'app-trace',
  template: `<svg viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true">
    <polyline class="cpu" [attr.points]="a()" />@if (gpuPoints()) { <polyline class="gpu" [attr.points]="gpuPoints()" /> }</svg>`,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: 64px; display: block; overflow: visible; }
    polyline { fill: none; stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    .cpu { stroke: var(--mint); } .gpu { stroke: var(--sky); }`,
})
export class Trace {
  cpu = input.required<number[]>();
  gpu = input<number[] | null>(null);
  protected a = computed(() => pts(this.cpu(), 100));
  protected gpuPoints = computed(() => (this.gpu() ? pts(this.gpu()!, 100) : ''));
}
