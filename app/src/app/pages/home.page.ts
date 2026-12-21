import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { readClipSeen, unseenClips } from '../home-util';
import { HOME_GRID, SECTIONS } from '../sections';
import { Session } from '../session';
import { Zoom, setNav, zoomName } from '../motion';
import type { SectionId } from '../sections';
import { Skeleton } from '../skeleton';
import { QUICK_MAX, QuickActions, batches } from '../quick-actions';
import { dropIndex } from '../quick-reorder';

const NOT_LISTED = "That program isn't in the list. Refresh and try again.";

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

    <div class="qhead">
      <h2>Quick actions</h2>
      @if (items().length) {
        <button class="btn ghost edit" type="button" (click)="editing.set(!editing())">{{ editing() ? 'Done' : 'Edit' }}</button>
      }
    </div>
    <div class="qas" [class.editing]="editing()" (pointermove)="dragMove($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragReset()" (lostpointercapture)="dragReset()">
      @for (a of items(); track a.id; let i = $index) {
        <div class="qa" [class.drag]="dragFrom() === i" [class.target]="dragFrom() >= 0 && dragTo() === i && dragFrom() !== i" [attr.data-index]="i"
          [style.transform]="dragFrom() === i ? 'translate(' + dragDx() + 'px,' + dragDy() + 'px) scale(1.08)' : null"
          (pointerdown)="dragStart($event, i)">
          <button class="go" type="button" [attr.aria-label]="editing() ? a.name + ' (editing)' : a.name" (click)="tap(a)">
            @if (icon(a.id); as src) {
              <img class="ico" [src]="src" alt="" width="48" height="48" />
            } @else {
              <span class="ico letter" aria-hidden="true">{{ a.name.charAt(0).toUpperCase() }}</span>
            }
            <span class="nm">{{ a.name }}</span>
          </button>
          @if (editing()) {
            <button class="rm" type="button" [attr.aria-label]="'Remove ' + a.name" (click)="quick.remove(a.id)"><span aria-hidden="true">✕</span></button>
          }
        </div>
      }
      @if (items().length < max) {
        <a class="qa addtile" [class.empty]="!items().length" routerLink="/apps" (click)="open('apps')">
          <span class="ico plus" aria-hidden="true">+</span>
          <span class="nm">{{ items().length ? 'Add' : 'Add your favourite programs' }}</span>
        </a>
      }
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
    .qhead { display: flex; align-items: center; justify-content: space-between; }
    .edit { min-height: var(--tap); min-width: var(--tap); padding: 0 var(--s4); }
    .qas { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--s2); }
    .qa { position: relative; display: grid; justify-items: center; align-content: start; min-width: 0; color: var(--text); text-decoration: none; }
    .go, .addtile { display: grid; justify-items: center; align-content: start; gap: 6px; width: 100%; min-height: var(--tap); padding: var(--s2) 2px; border: 0; border-radius: 16px; background: none; color: inherit; font: 500 12px/1.2 Barlow, sans-serif; cursor: pointer; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .addtile { grid-column: span 1; }
    .addtile.empty { grid-column: 1 / -1; grid-auto-flow: column; justify-content: start; align-items: center; gap: var(--s3); padding: var(--s3); text-align: left; }
    .addtile.empty .nm { display: block; -webkit-line-clamp: unset; text-align: left; color: var(--dim); font-size: 14px; }
    .ico { width: 48px; height: 48px; border-radius: 14px; object-fit: contain; }
    .letter { display: grid; place-items: center; background: var(--glass-strong); font: 700 22px Barlow, sans-serif; }
    .plus { display: grid; place-items: center; border: 1.5px dashed var(--glass-border); background: var(--glass); font-size: 26px; }
    .nm { max-width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-align: center; overflow-wrap: anywhere; }
    .qas.editing { padding-top: 24px; row-gap: 24px; }
    .editing .qa:not(.addtile) { touch-action: none; animation: wiggle 0.3s ease-in-out infinite alternate; }
    .editing .qa.drag { animation: none; opacity: 0.8; z-index: 2; pointer-events: none; }
    .editing .qa.target .go { background: var(--glass-strong); outline: 2px dashed var(--mint); outline-offset: -2px; }
    @keyframes wiggle { from { transform: rotate(-2deg); } to { transform: rotate(2deg); } }
    @media (prefers-reduced-motion: reduce) { .editing .qa:not(.addtile) { animation: none; } }
    .rm { position: absolute; top: -24px; right: 0; width: var(--tap); height: var(--tap); display: grid; place-items: center; border: 0; background: none; color: var(--text); cursor: pointer;
      span { width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; background: var(--glass-strong); border: 1px solid var(--glass-border); font-size: 12px; }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: -4px; } }
    .grid { display: grid; gap: var(--grid-gap); grid-template-columns: repeat(4, 1fr); }
    .tile { position: relative; overflow: hidden; display: grid; justify-items: center; align-content: center; gap: 6px; aspect-ratio: 1; min-width: var(--tap); min-height: var(--tap); padding: 6px; color: var(--text); text-decoration: none; font: 600 12px Barlow, sans-serif;
      background: var(--glass); border: 1px solid var(--glass-border); border-radius: 20px; box-shadow: 0 8px 22px var(--shadow), inset 0 1px 0 var(--glass-hi); -webkit-backdrop-filter: blur(var(--glass-blur, 24px)) saturate(1.5); backdrop-filter: blur(var(--glass-blur, 24px)) saturate(1.5); }
    .tile svg { width: 26px; height: 26px; fill: var(--mint); }
    .tile:active { background: var(--glass-strong); }
    .tile:focus-visible, .stats:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
    .badge { position: absolute; top: 8px; right: 8px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 99px; background: var(--mint); color: var(--ink); font: 700 11px/18px Barlow, sans-serif; text-align: center; }`,
})
export class HomePage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly quick = inject(QuickActions);
  protected readonly items = this.quick.items;
  protected readonly max = QUICK_MAX;
  protected readonly editing = signal(false);
  protected readonly dragFrom = signal(-1);
  protected readonly dragTo = signal(-1);
  protected readonly dragDx = signal(0);
  protected readonly dragDy = signal(0);
  private dragX = 0;
  private dragY = 0;
  private dragEl: HTMLElement | null = null;
  private dragId = -1;
  private readonly asked = new Set<string>();
  protected readonly ids = HOME_GRID;
  protected readonly sections = SECTIONS;
  protected readonly zoom = inject(Zoom);
  protected readonly zoomName = zoomName;
  private readonly seen = readClipSeen(this.conn.clips());
  protected readonly unseen = computed(() => unseenClips(this.conn.clips(), this.seen));

  constructor() {
    // When online, ask once for the icons of saved programs that have none yet.
    effect(() => {
      if (this.conn.state() !== 'online') return;
      const icons = this.quick.icons();
      const need = this.items().map((a) => a.id).filter((id) => icons[id] === undefined && !this.asked.has(id));
      if (need.length) untracked(() => void this.fetchIcons(need));
    });
    inject(DestroyRef).onDestroy(() => { this.dead = true; });
  }
  private dead = false;

  private async fetchIcons(need: string[]): Promise<void> {
    need.forEach((id) => this.asked.add(id));
    for (const appIds of batches(need, 24)) {
      try {
        const got = await this.conn.send('apps.icons', { appIds }, 20_000);
        if (this.dead) return;
        if (!got || typeof got !== 'object') continue;
        const clean: Record<string, string | null> = {};
        for (const [k, v] of Object.entries(got)) clean[k] = typeof v === 'string' && v.startsWith('data:image/') ? v : null;
        this.quick.setIcons(clean);
      } catch { /* letter tiles stay */ }
    }
  }

  protected icon(id: string): string | null {
    const v = this.quick.icons()[id];
    return typeof v === 'string' && v.startsWith('data:image/') ? v : null;
  }

  protected async tap(a: { id: string; name: string }): Promise<void> {
    if (this.editing()) return;
    try {
      await this.conn.send('apps.open', { appId: a.id });
      this.session.say(`Opening ${a.name} on your laptop`);
    } catch (e) {
      const m = (e as Error).message;
      if (m === NOT_LISTED) { this.session.say("That program isn't on this laptop any more.", true); this.editing.set(true); }
      else this.session.say(m, true);
    }
  }

  protected dragStart(e: PointerEvent, i: number): void {
    if (!this.editing() || !e.isPrimary || e.button !== 0 || (e.target as HTMLElement).closest('.rm')) return;
    this.dragReset();
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
    this.dragEl = el; this.dragId = e.pointerId;
    this.dragX = e.clientX; this.dragY = e.clientY;
    this.dragDx.set(0); this.dragDy.set(0);
    this.dragTo.set(i);
    this.dragFrom.set(i);
  }

  private rects(host: HTMLElement) {
    return [...host.querySelectorAll<HTMLElement>('.qa[data-index]')].map((t) => t.getBoundingClientRect());
  }

  protected dragMove(e: PointerEvent): void {
    if (this.dragFrom() < 0 || e.pointerId !== this.dragId) return;
    this.dragDx.set(e.clientX - this.dragX);
    this.dragDy.set(e.clientY - this.dragY);
    this.dragTo.set(dropIndex(e.clientX, e.clientY, this.rects(e.currentTarget as HTMLElement)));
  }

  protected dragEnd(e: PointerEvent): void {
    const from = this.dragFrom();
    const ok = from >= 0 && e.pointerId === this.dragId && this.editing();
    const to = ok ? dropIndex(e.clientX, e.clientY, this.rects(e.currentTarget as HTMLElement)) : -1;
    this.dragReset();
    if (ok && to >= 0 && to !== from) this.quick.move(from, to);
  }

  protected dragReset(): void {
    const el = this.dragEl;
    this.dragEl = null;
    if (el) { try { el.releasePointerCapture?.(this.dragId); } catch { /* already released */ } }
    this.dragFrom.set(-1); this.dragTo.set(-1);
    this.dragDx.set(0); this.dragDy.set(0);
  }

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
