import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-skeleton',
  template: `@for (r of list(); track r) { <div class="row"></div> }`,
  styles: `
    :host { display: grid; gap: var(--s2); }
    .row { height: 16px; border-radius: 8px; background: linear-gradient(90deg, var(--track) 25%, var(--glass-strong) 50%, var(--track) 75%); background-size: 200% 100%; animation: shimmer 1.4s linear infinite; }
    @keyframes shimmer { to { background-position: -200% 0; } }
    @media (prefers-reduced-motion: reduce) { .row { animation: none; } }`,
})
export class Skeleton {
  readonly rows = input(3);
  protected readonly list = computed(() => Array.from({ length: this.rows() }, (_, i) => i));
}
