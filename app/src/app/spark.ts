import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-spark',
  template: `<svg viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><polyline [attr.points]="points()" /></svg>`,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: 32px; display: block; }
    polyline { fill: none; stroke: var(--yellow); stroke-width: 1.5; vector-effect: non-scaling-stroke; filter: drop-shadow(0 0 2px var(--yellow)); }`,
})
export class Spark {
  values = input.required<number[]>();
  max = input(100);
  protected points = computed(() => {
    const v = this.values();
    return v.map((y, i) => `${v.length > 1 ? (i / (v.length - 1)) * 120 : 0},${30 - (Math.min(y, this.max()) / this.max()) * 28}`).join(' ');
  });
}
