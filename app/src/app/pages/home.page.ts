import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { readClipSeen, unseenClips } from '../home-util';
import { HOME_GRID, SECTIONS } from '../sections';
import { Session } from '../session';
import { Zoom, setNav, zoomName } from '../motion';
import type { SectionId } from '../sections';
import { Skeleton } from '../skeleton';

const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, Skeleton],
  template: `
    <a class="stats glass" routerLink="/stats" [attr.aria-label]="label()" (click)="open(null)">
      @if (cols(); as c) {
        @for (x of c; track x.label) {
          <div class="col">
            <b>{{ x.value }}</b>
            <small>{{ x.label }}</small>
            <span class="meter"><u [style.width.%]="x.fill"></u></span>
          </div>
        }
      } @else {
        <app-skeleton class="sk" [rows]="3" />
      }
    </a>

    <h2>Quick actions</h2>
    <div class="qas">
      <div class="qa add" aria-disabled="true">
        <span class="ic" aria-hidden="true">+</span>
        <span>Add apps (coming soon)</span>
      </div>
    </div>

    <h2>Everything</h2>
    <nav class="grid g4" aria-label="All sections">
      @for (id of ids; track id) {
        <a class="tile rip" [routerLink]="sections[id].path" [style.view-transition-name]="zoomName(id, zoom.from())" (click)="open(id)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="sections[id].icon" /></svg>
          <span class="lbl">{{ sections[id].label }}</span>
          @if (id === 'clipboard' && unseen() > 0) { <span class="badge">{{ unseen() }}</span> }
        </a>
      }
    </nav>`,
  styles: `
    :host { display: block; }
    h2 { margin: var(--s5) 0 var(--s3); }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); padding: var(--s3) var(--s2); min-height: var(--tap); color: var(--text); text-decoration: none; }
    .stats:has(.sk) { display: block; padding: var(--card-pad); }
    .col { display: grid; justify-items: center; gap: 2px; }
    .col + .col { border-left: 1px solid var(--track); }
    .col b { font: 700 22px/1 Barlow, sans-serif; }
    .col small { color: var(--dim); font-size: 12px; }
    .meter { width: 54px; height: 4px; border-radius: 4px; background: var(--track); overflow: hidden; margin-top: 4px; }
    .meter u { display: block; height: 100%; background: linear-gradient(90deg, var(--mint), var(--sky)); border-radius: 4px; }
    .qas { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--s2); }
    .qa { display: grid; grid-template-columns: auto 1fr; align-items: center; grid-column: span 5; gap: var(--s2); padding: var(--s3); min-height: 64px; color: var(--dim); font: 500 14px/1.2 Barlow, sans-serif; }
    .qa .ic { width: 52px; height: 52px; border-radius: 16px; display: grid; place-items: center; background: var(--glass); border: 1.5px dashed var(--glass-border); color: var(--text); font-size: 26px; }
    .grid { display: grid; gap: var(--grid-gap); grid-template-columns: repeat(4, 1fr); }
    .tile { position: relative; overflow: hidden; display: grid; justify-items: center; align-content: center; gap: 6px; aspect-ratio: 1; min-width: var(--tap); min-height: var(--tap); padding: 6px; color: var(--text); text-decoration: none; font: 600 12px Barlow, sans-serif;
      background: var(--glass); border: 1px solid var(--glass-border); border-radius: 20px; box-shadow: 0 8px 22px var(--shadow), inset 0 1px 0 var(--glass-hi); -webkit-backdrop-filter: blur(var(--glass-blur, 24px)) saturate(1.5); backdrop-filter: blur(var(--glass-blur, 24px)) saturate(1.5); }
    .tile svg { width: 26px; height: 26px; fill: var(--mint); }
    .tile:active { background: var(--glass-strong); }
    .tile:focus-visible, .stats:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
    .badge { position: absolute; top: 8px; right: 8px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 99px; background: var(--mint); color: var(--ink); font: 700 11px/18px Barlow, sans-serif; text-align: center; }`,
})
export class HomePage {
  private readonly conn = inject(Session).conn;
  protected readonly ids = HOME_GRID;
  protected readonly sections = SECTIONS;
  protected readonly zoom = inject(Zoom);
  protected readonly zoomName = zoomName;
  private readonly seen = readClipSeen(this.conn.clips());
  protected readonly unseen = computed(() => unseenClips(this.conn.clips(), this.seen));

  /** A card opens its page with a zoom from the card; the stats strip just slides forward. */
  protected open(id: SectionId | null): void {
    this.zoom.from.set(id);
    setNav('fwd');
  }

  protected readonly label = computed(() => {
    const c = this.cols();
    return c ? 'Stats: ' + c.map((x) => `${x.label === 'Temp' ? 'temperature' : x.label === 'GPU temp' ? 'GPU temperature' : x.label} ${x.value}`).join(', ') : 'Stats, loading';
  });

  protected readonly cols = computed(() => {
    const s = this.conn.stats();
    if (!s) return null;
    const cpuTemp = s.cpu.temp;
    const temp = cpuTemp ?? s.gpu?.temp ?? null;
    return [
      { label: 'CPU', value: `${pct(s.cpu.load)}%`, fill: pct(s.cpu.load) },
      { label: 'GPU', value: s.gpu ? `${pct(s.gpu.load)}%` : '—', fill: s.gpu ? pct(s.gpu.load) : 0 },
      { label: cpuTemp === null && temp !== null ? 'GPU temp' : 'Temp', value: temp === null ? '—' : `${Math.round(temp)}°`, fill: temp === null ? 0 : pct(temp) },
    ];
  });
}
