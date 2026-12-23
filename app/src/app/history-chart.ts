import { Component, computed, input, output } from '@angular/core';
import { clock, nearest, segments, when, type Point } from './history-util';

export interface Series { name: string; index: 1 | 2 | 3 | 4 | 5 | 6 }

const W = 300, H = 100;

/** One card: a line for each series over the same hours, drawn as SVG. Touching it picks a time. */
@Component({
  selector: 'app-history-chart',
  template: `
    <h2>{{ title() }}</h2>
    <p class="legend">
      @for (s of lines(); track s.name; let i = $index) {
        <span><svg viewBox="0 0 22 4" aria-hidden="true"><path [class]="'line s' + i" d="M1 2H21" /></svg>{{ s.name }}</span>
      }
    </p>
    @if (lines().length) {
      <div class="graph">
      <div class="y" aria-hidden="true"><span>{{ top() }}{{ unit() }}</span><span>{{ min() }}{{ unit() }}</span></div>
      <div class="plot" style="touch-action: pan-y" (pointerdown)="touch($event)" (pointermove)="drag($event)">
        <svg [attr.viewBox]="viewBox" preserveAspectRatio="none" aria-hidden="true">
          <path class="grid" d="M0 0H300M0 50H300M0 100H300" />
          @for (s of lines(); track s.name; let i = $index) { <path [class]="'line s' + i" [attr.d]="s.d" /> }
          @if (cursor() !== null) { <path class="cursor" [attr.d]="'M' + cursor() + ' 0V100'" /> }
        </svg>
      </div>
      </div>
      <div class="x" aria-hidden="true">@for (t of times(); track $index) { <span>{{ t }}</span> }</div>
      <p class="read">{{ read() }}</p>
      <p class="sr">{{ summary() }}</p>
    } @else {
      <p class="hint">{{ empty() }}</p>
    }`,
  styles: `
    :host { display: block; position: relative; padding-bottom: var(--s3); }
    h2 { margin-bottom: var(--s2); }
    p { margin: 0; }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s1) var(--s4); font-size: 14px; margin-bottom: var(--s2);
      span { display: inline-flex; align-items: center; gap: var(--s2); }
      svg { width: 22px; height: 4px; } }
    .graph { display: flex; gap: var(--s2); }
    .y, .x { display: flex; justify-content: space-between; color: var(--dim); font-size: 12px; }
    .y { flex: none; flex-direction: column; align-items: flex-end; width: 34px; line-height: 1; }
    .x { padding-left: calc(34px + var(--s2)); }
    .plot { flex: 1; min-width: 0; cursor: crosshair; padding: var(--s1) 0;
      svg { display: block; width: 100%; height: 120px; overflow: visible; } }
    path { fill: none; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
    .line { stroke-width: 2.5px; }
    .s0 { stroke: var(--mint-text); }
    .s1 { stroke: var(--sky-text); stroke-dasharray: 5 5; }
    .grid { stroke: var(--line); stroke-width: 1px; }
    .cursor { stroke: var(--text); stroke-width: 1px; }
    .read { min-height: 3em; margin-top: var(--s2); font-size: 14px; overflow-wrap: anywhere; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }`,
})
export class HistoryChart {
  readonly title = input.required<string>();
  readonly unit = input('%');
  readonly series = input.required<Series[]>();
  readonly points = input.required<Point[]>();
  readonly step = input.required<number>();
  readonly start = input.required<number>();
  readonly end = input.required<number>();
  readonly min = input(0);
  readonly picked = input<number | null>(null);
  readonly empty = input('No readings.');
  readonly pick = output<number>();
  protected readonly viewBox = `0 0 ${W} ${H}`;

  // only what has a reading at all
  private readonly shown = computed(() => this.series().filter((s) => this.points().some((p) => p[s.index] !== null)));
  protected readonly top = computed(() => Math.ceil(this.points().reduce((m, p) => this.shown().reduce((n, s) => Math.max(n, p[s.index] ?? 0), m), 100)));

  private x(t: number): number { return +(((t - this.start()) / (this.end() - this.start())) * W).toFixed(1); }
  private y(v: number): number { return +(H - (Math.max(0, v - this.min()) / (this.top() - this.min())) * H).toFixed(1); }

  protected readonly lines = computed(() => this.shown().map((s) => ({
    ...s,
    // a missing reading leaves a gap, the same as a missing minute
    d: segments(this.points().filter((p) => p[s.index] !== null), this.step())
      .map((run) => run.map((p, i) => `${i ? 'L' : 'M'}${this.x(p[0])} ${this.y(p[s.index]!)}`).join('') + (run.length === 1 ? 'h0' : '')).join(''),
  })));

  protected readonly times = computed(() => [this.start(), (this.start() + this.end()) / 2, this.end()].map(clock));

  private readonly at = computed(() => (this.picked() === null ? null : nearest(this.points(), this.picked()!)));
  protected readonly cursor = computed(() => (this.at() ? this.x(this.at()![0]) : null));
  protected readonly read = computed(() => {
    const p = this.at();
    if (!p) return 'Touch the chart to see a time.';
    const values = this.shown().map((s) => `${s.name} ${p[s.index] === null ? '—' : p[s.index] + this.unit()}`);
    return [when(p[0], this.end()), ...values, ...(p[7] ? [p[7]] : [])].join(' · ');
  });

  protected readonly summary = computed(() => this.shown().map((s) => {
    const has = this.points().filter((p) => p[s.index] !== null);
    const high = has.reduce((a, p) => (p[s.index]! > a[s.index]! ? p : a));
    const low = Math.min(...has.map((p) => p[s.index]!));
    return `${s.name}: ${low}${this.unit()} to ${high[s.index]}${this.unit()}, highest at ${when(high[0], this.end())}.`;
  }).join(' '));

  protected touch(e: PointerEvent): void {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    if (!box.width) return;
    this.pick.emit(this.start() + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (this.end() - this.start()));
  }
  // a finger, or a held mouse button
  protected drag(e: PointerEvent): void { if (e.buttons) this.touch(e); }
}
