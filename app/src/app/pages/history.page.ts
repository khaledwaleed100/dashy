import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HistoryChart, type Series } from '../history-chart';
import { busiest, parseHistory, when, type Day } from '../history-util';
import { PageHead } from '../page-head';
import { Session } from '../session';

type Hours = 1 | 6 | 24;

@Component({
  selector: 'app-history-page',
  imports: [PageHead, HistoryChart, RouterLink],
  template: `
    <app-page-head section="history"><a class="link stats" routerLink="/stats">Stats</a></app-page-head>
    <div class="range" role="radiogroup" aria-label="How far back">
      @for (h of ranges; track h) {
        <button class="chip" role="radio" [attr.aria-checked]="hours() === h" [class.on]="hours() === h" (click)="choose(h)">{{ h }} h</button>
      }
    </div>
    @if (old()) {
      <p class="hint" role="status">Update Dashy on your laptop to see history.</p>
    } @else if (view(); as v) {
      @for (c of charts; track c.title) {
        <app-history-chart class="glass list" [title]="c.title" [unit]="c.unit" [min]="c.min" [series]="c.series" [empty]="c.empty"
          [points]="v.points" [step]="v.step" [start]="v.start" [end]="v.end" [picked]="picked()" (pick)="picked.set($event)" />
      }
      <section class="glass list busy">
        <h2>Busiest moments</h2>
        @if (moments().length) {
          <ul class="rows">
            @for (p of moments(); track p[0]) { <li><span>{{ when(p[0], v.end) }} · {{ p[7] ?? 'Program not noted' }}</span><b>{{ p[1] }}%</b></li> }
          </ul>
        } @else {
          <p class="hint">No long busy stretches.</p>
        }
      </section>
      <p class="hint">A break in a line means the laptop was asleep or off.</p>
    } @else {
      <p class="hint" role="status">{{ message() }}</p>
    }`,
  styles: `
    :host { display: block; }
    .stats { margin-left: auto; display: inline-flex; align-items: center; min-width: var(--tap); color: var(--text); text-decoration: underline; }
    .range { display: flex; gap: var(--s2); margin-bottom: var(--s3); }
    .chip { flex: 1; min-height: var(--tap); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    app-history-chart + app-history-chart, app-history-chart + .busy { margin-top: var(--gap); }
    .busy li { flex-wrap: nowrap; span { min-width: 0; overflow-wrap: anywhere; } }`,
})
export class HistoryPage {
  private readonly conn = inject(Session).conn;
  protected readonly when = when;
  protected readonly ranges: Hours[] = [1, 6, 24];
  protected readonly charts: { title: string; unit: string; min: number; empty: string; series: Series[] }[] = [
    { title: 'Load', unit: '%', min: 0, empty: 'No load readings.', series: [{ name: 'Processor', index: 1 }, { name: 'Graphics', index: 3 }] },
    { title: 'Temperature', unit: '°C', min: 20, empty: 'No temperature readings.', series: [{ name: 'Processor', index: 2 }, { name: 'Graphics', index: 4 }] },
    { title: 'Memory and battery', unit: '%', min: 0, empty: 'No readings.', series: [{ name: 'Memory', index: 5 }, { name: 'Battery', index: 6 }] },
  ];
  protected readonly hours = signal<Hours>(24);
  protected readonly picked = signal<number | null>(null);
  private readonly day = signal<Day | null>(null);
  private readonly error = signal('');
  // an older laptop program records nothing
  protected readonly old = computed(() => { const f = this.conn.features(); return !!f && !f.includes('history'); });

  // The axis ends at the newest point, by the laptop's clock: the phone's may be wrong.
  protected readonly view = computed(() => {
    const d = this.day();
    if (!d?.points.length) return null;
    const end = d.points[d.points.length - 1][0], start = end - this.hours() * 3_600_000;
    return { step: d.step, start, end, points: d.points.filter((p) => p[0] >= start) };
  });
  protected readonly moments = computed(() => busiest(this.view()?.points ?? []));
  protected readonly message = computed(() => {
    if (this.day()) return 'Nothing here yet. History starts when Dashy starts on your laptop.';
    if (this.conn.state() !== 'online') return "Can't reach your laptop. History shows when it is back.";
    return this.error() || 'Reading your laptop…';
  });
  private asked = 0; // only the newest question's answer counts

  constructor() {
    effect((onCleanup) => {
      const hours = this.hours();
      if (this.conn.state() !== 'online' || this.old()) return;
      const refresh = () => { if (document.visibilityState !== 'hidden') void this.load(hours); };
      untracked(refresh);
      const id = setInterval(refresh, 60_000);
      document.addEventListener('visibilitychange', refresh);
      onCleanup(() => { clearInterval(id); document.removeEventListener('visibilitychange', refresh); });
    });
  }

  protected choose(h: Hours): void {
    if (h === this.hours()) return;
    this.asked++;
    this.day.set(null);
    this.error.set('');
    this.picked.set(null);
    this.hours.set(h);
  }

  private async load(hours: Hours): Promise<void> {
    if (!this.day()) this.error.set(''); // or an old "Connection lost." hides "Reading your laptop…"
    const mine = ++this.asked;
    let day: Day | null = null, error = "Couldn't read the history.";
    try { day = parseHistory(await this.conn.send('history.get', { hours })); }
    catch (e) { error = (e as Error).message; }
    if (mine !== this.asked) return;
    // a failed refresh keeps what is already on screen
    if (day) { this.day.set(day); this.error.set(''); } else this.error.set(error);
  }
}
