import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { readClipSeen, unseenClips } from '../home-util';
import { HOME_GRID, SECTIONS } from '../sections';
import { Session } from '../session';
import { Sheet } from '../sheet';
import { iconQueue } from '../icon-queue';
import { DISCORD, QUICK_MAX, QuickActions, discordButton } from '../quick-actions';
import { dropIndex } from '../quick-reorder';

const UPDATE = 'Update Dashy on your laptop to use this.';
const SETUP_KEY = 'discord-setup-v1';
const NOT_LISTED = "That program isn't in the list. Refresh and try again.";

function setupDone(): boolean {
  try { return localStorage.getItem(SETUP_KEY) === '1'; } catch { return false; }
}

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, Sheet],
  template: `
    @if (playing(); as t) {
      <a class="now glass" routerLink="/media">
        @if (cover(); as src) { <img class="art" [src]="src" alt="" /> }
        @else { <span class="art" aria-hidden="true"><svg viewBox="0 0 24 24"><path [attr.d]="sections.media.icon" /></svg></span> }
        <span class="song"><b dir="auto">{{ t.title || 'Unknown title' }}</b><small dir="auto">{{ t.artist || 'Playing on your laptop' }}</small></span>
      </a>
    }

    <nav class="grid" aria-label="All sections">
      @for (id of ids; track id) {
        <a class="tile rip" [routerLink]="sections[id].path">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="sections[id].icon" /></svg>
          <span class="lbl">{{ sections[id].label }}</span>
          @if (id === 'stats' && hottest() !== null) { <span class="heat"><span class="sr">hottest part </span>{{ hottest() }}°</span> }
          @if (id === 'clipboard' && unseen() > 0) { <span class="badge">{{ unseen() }}<span class="sr"> new</span></span> }
        </a>
      }
    </nav>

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
            @if (discord(a.id); as d) {
              <span class="ico letter" aria-hidden="true"><svg viewBox="0 0 24 24"><path [attr.d]="d.path" /></svg></span>
            } @else if (icon(a.id); as src) {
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
        <a class="qa addtile" [class.empty]="!items().length" routerLink="/apps" [queryParams]="{ add: 1 }">
          <span class="ico plus" aria-hidden="true">+</span>
          <span class="nm">{{ items().length ? 'Add' : 'Add your favourite programs' }}</span>
        </a>
      }
    </div>
    @if (editing() && hasDiscord()) { <p class="hint">Tap a Discord button to see its setup.</p> }
    <app-sheet title="Set up the Discord buttons" [(open)]="setup">
      <p>In Discord on your laptop, open Settings, then Keybinds. For each button: tap Add a Keybind, choose the action, tap Record Keybind, then tap the button here.</p>
      @for (d of buttons; track d.id) {
        <button class="btn ghost press" type="button" [attr.aria-label]="'Press it for me: Toggle ' + title(d.kind)" (click)="press(d.kind)">Toggle {{ title(d.kind) }}: Press it for me</button>
      }
      <p class="hint">Discord doesn't tell Dashy whether you are muted, so these buttons never show on or off.</p>
      <button class="btn done" type="button" (click)="finish()">Done</button>
    </app-sheet>`,
  styles: `
    :host { display: block; }
    h2 { margin: var(--s5) 0 var(--s3); }
    .now { display: flex; align-items: center; gap: var(--s3); padding: var(--s3); margin-bottom: var(--gap); min-height: var(--tap); color: var(--text); text-decoration: none; }
    .art { flex: none; width: 56px; height: 56px; border-radius: 16px; object-fit: cover; display: grid; place-items: center; background: var(--glass-strong);
      svg { width: 28px; height: 28px; fill: var(--mint); } }
    .song { min-width: 0; display: grid; gap: 2px; }
    .song :is(b, small) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .song b { font: 600 17px/1.25 Barlow, sans-serif; }
    .song small { color: var(--dim); font-size: 14px; }
    .qhead { display: flex; align-items: center; justify-content: space-between; margin-top: var(--s4); h2 { margin: 0; } }
    .edit { width: auto; min-height: var(--tap); min-width: var(--tap); padding: 0 var(--s4); }
    .qas { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--s2); margin-top: var(--s2); }
    .qa { position: relative; display: grid; justify-items: center; align-content: start; min-width: 0; color: var(--text); text-decoration: none; }
    .go, .addtile { display: grid; justify-items: center; align-content: start; gap: 6px; width: 100%; min-height: var(--tap); padding: var(--s2) 2px; border: 0; border-radius: 16px; background: none; color: inherit; font: 500 12px/1.2 Barlow, sans-serif; cursor: pointer; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .addtile { grid-column: span 1; }
    .addtile.empty { grid-column: 1 / -1; grid-auto-flow: column; justify-content: start; align-items: center; gap: var(--s3); padding: var(--s3); text-align: left; }
    .addtile.empty .nm { display: block; -webkit-line-clamp: unset; text-align: left; color: var(--dim); font-size: 14px; }
    .ico { width: 48px; height: 48px; border-radius: 14px; object-fit: contain; }
    .letter { display: grid; place-items: center; background: var(--glass-strong); font: 700 22px Barlow, sans-serif; }
    .letter svg { width: 26px; height: 26px; fill: var(--mint); }
    .hint { margin: var(--s3) 0; color: var(--dim); font-size: 14px; }
    .press { margin-bottom: var(--s2); }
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
    .grid { display: flex; flex-wrap: wrap; gap: var(--grid-gap); } /* three columns; fewer when large text needs the room, so no word is broken */
    .tile { position: relative; overflow: hidden; flex: 1 1 calc((100% - 2 * var(--grid-gap)) / 3 - .1px); min-width: min-content; display: flex; flex-direction: column; justify-content: space-between; gap: var(--s2); min-height: 92px; padding: var(--s3) 10px; color: var(--text); text-decoration: none; font: 600 15px/1.25 Barlow, sans-serif;
      background: linear-gradient(160deg, var(--glass-strong), var(--glass) 60%); border: 1px solid var(--glass-border); border-radius: 20px; box-shadow: inset 0 1px 0 var(--glass-hi); }
    .tile svg { flex: none; width: 24px; height: 24px; fill: var(--mint); }
    :host-context(html.photo) :is(.tile, .art) svg { fill: color-mix(in srgb, var(--mint) 45%, var(--text)); } /* readable on any photo */
    .tile:active { background: var(--glass-strong); }
    .tile:focus-visible, .now:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
    .heat { position: absolute; top: 14px; right: 10px; font-size: 15px; line-height: 20px; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .badge { position: absolute; top: 8px; right: 8px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 99px; background: var(--mint); color: var(--ink); font: 700 11px/18px Barlow, sans-serif; text-align: center; }`,
})
export class HomePage {
  /** False while Home is only seen behind a page that leaves: it asks the laptop for nothing then. */
  readonly live = input(true);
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
  // One apps.icons request at a time. A null is stored only when the laptop answered after a scan; a failed ask stores nothing and is retried.
  private readonly iconQ = iconQueue({
    send: (appIds) => this.conn.send('apps.icons', { appIds }, 20_000),
    onGot: (clean) => this.quick.setIcons(clean),
  });
  protected readonly ids = HOME_GRID;
  protected readonly sections = SECTIONS;
  private readonly seen = computed(() => { this.live(); return readClipSeen(untracked(this.conn.clips)); });
  protected readonly unseen = computed(() => unseenClips(this.conn.clips(), this.seen()));
  protected readonly playing = computed(() => { const t = this.conn.track(); return t?.playing ? t : null; });
  protected readonly cover = computed(() => { const a = this.conn.art(); return a && a.key === this.playing()?.key ? a.data : null; });
  /** The hottest temperature the laptop reports, or null when it reports none or can't be reached. */
  protected readonly hottest = computed(() => {
    const s = this.conn.stats();
    const all = [s?.cpu.temp, s?.gpu?.temp].filter((t): t is number => typeof t === 'number');
    return all.length && this.conn.state() === 'online' ? Math.round(Math.max(...all)) : null;
  });

  protected readonly buttons = DISCORD;
  protected readonly discord = discordButton;
  protected readonly setup = signal(false);
  protected readonly hasDiscord = computed(() => this.items().some((a) => discordButton(a.id)));

  constructor() {
    // When online, ask once for the icons of saved programs that have none yet.
    effect(() => {
      if (!this.live() || this.conn.state() !== 'online') return;
      const icons = this.quick.icons();
      const need = this.items().map((a) => a.id).filter((id) => icons[id] === undefined && !discordButton(id));
      if (need.length) untracked(() => this.iconQ.want(need));
    });
    // Nothing left to rearrange: leave edit mode so the next program added doesn't appear already wiggling.
    effect(() => { if (this.items().length === 0) untracked(() => this.editing.set(false)); });
    inject(DestroyRef).onDestroy(() => this.iconQ.stop());
  }

  protected icon(id: string): string | null {
    const v = this.quick.icons()[id];
    return typeof v === 'string' && v.startsWith('data:image/') ? v : null;
  }

  protected async tap(a: { id: string; name: string }): Promise<void> {
    const d = discordButton(a.id);
    if (this.editing()) { if (d) this.setup.set(true); return; }
    if (d) {
      if (this.tooOld()) return;
      if (!setupDone()) { this.setup.set(true); return; }
      await this.press(d.kind);
      return;
    }
    try {
      await this.conn.send('apps.open', { appId: a.id }, 20_000);
      this.session.say(`Opening ${a.name} on your laptop`);
    } catch (e) {
      const m = (e as Error).message;
      if (m === NOT_LISTED) { this.session.say("That program isn't on this laptop any more.", true); this.editing.set(true); }
      else this.session.say(m, true);
    }
  }

  protected title(kind: string): string { return kind === 'mute' ? 'Mute' : 'Deafen'; }

  /** A laptop whose Dashy can't press these keys yet. Unknown (not connected) isn't "old". */
  private tooOld(): boolean {
    const f = this.conn.features();
    if (!f || f.includes('discord')) return false;
    this.session.say(UPDATE, true);
    return true;
  }

  protected async press(kind: 'mute' | 'deafen'): Promise<void> {
    if (this.tooOld()) return;
    try {
      await this.conn.send('discord.press', { kind });
      this.session.say(`Pressed Discord ${kind} on your laptop`);
    } catch (e) { this.session.say((e as Error).message, true); }
  }

  protected finish(): void {
    try { localStorage.setItem(SETUP_KEY, '1'); } catch { /* storage full: the sheet shows again */ }
    this.setup.set(false);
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
    // a tap in edit mode: the capture swallows the button's click, so a Discord button's setup opens here
    const tapped = ok && Math.hypot(e.clientX - this.dragX, e.clientY - this.dragY) < 8 && !!discordButton(this.items()[from]?.id ?? '');
    this.dragReset();
    if (tapped) { this.setup.set(true); return; }
    if (ok && to >= 0 && to !== from) this.quick.move(from, to);
  }

  protected dragReset(): void {
    const el = this.dragEl;
    this.dragEl = null;
    if (el) { try { el.releasePointerCapture?.(this.dragId); } catch { /* already released */ } }
    this.dragFrom.set(-1); this.dragTo.set(-1);
    this.dragDx.set(0); this.dragDy.set(0);
  }
}
