import { Component, DestroyRef, type ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AWAY_HOME_ONLY, isAway } from '../features';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { firstLetter, searchApps } from '../app-search';
import { iconQueue } from '../icon-queue';
import { PageHead } from '../page-head';
import type { AppEntry } from '../protocol';
import { DISCORD, QUICK_MAX, QuickActions, discordButton } from '../quick-actions';
import { Session } from '../session';
import { Skeleton } from '../skeleton';

const LIST_MS = 20_000, ICON_MS = 20_000, OPEN_MS = 20_000, BATCH = 24, COAST_MS = 150, ARRIVE_MS = 400;

/** A name cut into matched and unmatched pieces; the template writes each one as text. */
function pieces(name: string, ranges: [number, number][]): { t: string; hit: boolean }[] {
  const out: { t: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) out.push({ t: name.slice(at, a), hit: false });
    out.push({ t: name.slice(a, b), hit: true });
    at = b;
  }
  if (at < name.length) out.push({ t: name.slice(at), hit: false });
  return out;
}

/** Every program on the laptop. /apps opens them; /apps?add=1 (from + on Home) adds them to Quick actions and never opens anything. */
@Component({
  selector: 'app-apps-page',
  imports: [PageHead, Skeleton],
  template: `
    @if (!add()) { <app-page-head section="apps" /> }
    <div #start class="start"></div>
    <div #bar class="bar" [class.stuck]="stuck()">
      @if (add()) {
        <header class="addhead">
          <h1>Add to Quick actions</h1>
          <button class="btn done" type="button" (click)="done()">Done</button>
        </header>
      }
      <form class="field" (submit)="enter($event)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z" /></svg>
        <input #field type="search" aria-label="Search your apps" placeholder="Search your apps" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
          [attr.enterkeyhint]="add() ? 'done' : 'go'" [value]="query()" (input)="search(field.value)" />
        @if (query()) {
          <button class="clear" type="button" aria-label="Clear search" (mousedown)="$event.preventDefault()" (click)="clear()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>
          </button>
        }
      </form>
    </div>
    @if (add()) {
      <p class="lead" role="status">{{ quick.items().length < max ? 'Tap an app to add it.' : 'Tap one with a tick to remove it.' }} {{ quick.items().length }} of {{ max }} chosen.</p>
    }
    @if (away()) {
      <p class="note glass" role="status">{{ homeOnly }}</p>
    } @else if (offline() && !all().length) {
      <p class="note glass" role="status">Your laptop isn't connected. Your apps will show here as soon as it is.</p>
    } @else if (loading() && !all().length) {
      <app-skeleton [rows]="6" />
    } @else if (failed() && !all().length) {
      <p class="note glass" role="status">Couldn't read the program list. Check the link and tap Refresh.</p>
    } @else if (!shown().length) {
      <p class="note glass" role="status">{{ query().trim() ? 'No app called “' + query().trim() + '”. Check the spelling, or refresh the list.' : 'No programs found. Tap Refresh to look again.' }}</p>
    } @else {
      <ul #rows class="rows-list glass" aria-label="Your apps" (pointerdown)="press($event)">
        @for (r of shown(); track r.app.id) {
          <li>
            <button class="app" type="button" [attr.aria-label]="r.app.name" [attr.aria-pressed]="add() ? r.pinned : null" (mousedown)="keepKeyboard($event)" (click)="tap($event, r.app)">
              @if (r.path) {
                <span class="ico letter" aria-hidden="true"><svg viewBox="0 0 24 24"><path [attr.d]="r.path" /></svg></span>
              } @else if (icons()[r.app.id]; as src) {
                <img class="ico" [src]="src" alt="" width="40" height="40" />
              } @else {
                <span class="ico letter" aria-hidden="true">{{ r.letter }}</span>
              }
              <span class="nm" dir="auto">@for (p of r.parts; track $index) {@if (p.hit) {<u>{{ p.t }}</u>} @else {{{ p.t }}}}</span>
            </button>
            <button class="pin" type="button" [attr.aria-label]="r.app.name + ' in Quick actions'" [attr.aria-pressed]="r.pinned" (mousedown)="$event.preventDefault()" (click)="pin($event, r.app)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="r.pinned ? 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z' : 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z'" /></svg>
            </button>
          </li>
        }
      </ul>
    }
    @if (!away()) { <button class="btn ghost refresh" type="button" [disabled]="reading()" (click)="load(true)">{{ reading() ? 'Reading the list…' : 'Refresh' }}</button> }`,
  styles: `
    :host { display: block; overflow-anchor: none; } /* new results must not drag the page along with an old row */
    .start { margin-top: calc(var(--sat) * -1); }
    /* body's overflow-x: hidden makes it a scroll container that never scrolls, and a sticky child would stick to that. "clip" cuts the same without one. */
    ::ng-deep body:has(app-apps-page) { overflow-x: clip; }
    /* Messages go to the bottom here: at the top they would cover the search field. */
    ::ng-deep body:has(app-apps-page) .toast { top: auto; bottom: calc(var(--home-room) + var(--sab) + var(--s5)); }
    .addhead { margin-bottom: var(--s2); display: flex; align-items: center; justify-content: space-between; gap: var(--s3); }
    h1 { margin: 0; font: 600 24px/1.15 Barlow, sans-serif; letter-spacing: -.01em; }
    .done { pointer-events: auto; width: auto; min-height: var(--tap); flex: none; }
    .lead { margin: 0 0 var(--s2); font-size: 14px; color: var(--text); }
    .note { margin: 0; padding: var(--s4); overflow-wrap: anywhere; }
    .bar { position: sticky; z-index: 2; top: 0; padding: calc(var(--sat) + var(--s2)) 0 var(--s3); pointer-events: none; }
    /* Once rows slide under the field, a short fade keeps them out of the status bar. */
    .bar::before { content: ''; position: absolute; z-index: -1; inset: 0 calc(var(--page-x) * -1) -8px; opacity: 0; background: linear-gradient(to bottom, var(--ink) 70%, transparent); }
    .bar.stuck { pointer-events: auto; } /* a tap beside the field must not reach the row hidden behind it */
    .bar.stuck::before { opacity: .92; }
    /* The same dark on white in every theme and over any photo: nothing here comes from the theme but the focus ring. */
    .field { --on: #16202b; position: relative; pointer-events: auto; color: var(--on); text-shadow: none; }
    .field > svg { position: absolute; left: 16px; top: 16px; width: 24px; height: 24px; fill: #52606d; pointer-events: none; }
    input { display: block; width: 100%; height: 56px; margin: 0; padding: 0 56px 0 50px; border: 1px solid #6b7785; border-radius: 18px; appearance: none; -webkit-appearance: none;
      color-scheme: light; background: #ffffff; color: #16202b; -webkit-text-fill-color: #16202b; caret-color: #16202b; font: 500 18px/1.3 Barlow, system-ui, sans-serif;
      &::placeholder { color: #5b6673; -webkit-text-fill-color: #5b6673; opacity: 1; }
      &::-webkit-search-cancel-button { display: none; }
      &:-webkit-autofill, &:autofill { -webkit-text-fill-color: #16202b; caret-color: #16202b; box-shadow: inset 0 0 0 60px #ffffff; }
      &:focus-visible { border-color: #16202b; outline: 3px solid var(--mint); outline-offset: 1px; } }
    .clear { position: absolute; right: 4px; top: 4px; width: 48px; height: 48px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 14px; background: none; cursor: pointer;
      svg { width: 24px; height: 24px; fill: #16202b; }
      &:active { background: #16202b1f; }
      &:focus-visible { outline: 2px solid #16202b; outline-offset: -4px; } }
    .rows-list { list-style: none; margin: 0; padding: 0; overflow: hidden; }
    li { display: flex; align-items: stretch; min-height: 64px; }
    li + li { border-top: 1px solid var(--line); }
    .app, .pin { border: 0; background: none; color: var(--text); cursor: pointer;
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: -3px; border-radius: 16px; } }
    .app { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--s3); padding: var(--s2) 0 var(--s2) var(--s4); font: 500 17px/1.25 Barlow, sans-serif; text-align: left; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
    .ico { flex: none; width: 40px; height: 40px; border-radius: 12px; object-fit: contain; }
    .letter { display: grid; place-items: center; background: var(--glass-strong); font: 700 19px Barlow, sans-serif; }
    .letter svg { width: 24px; height: 24px; fill: var(--mint); }
    .nm { flex: 1; min-width: 0; text-align: left; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
      u { font-weight: 600; text-decoration: underline 2px; text-underline-offset: 3px; } }
    .pin { flex: none; width: 60px; display: grid; place-items: center; padding: 0;
      svg { width: 36px; height: 36px; padding: 6px; border-radius: 12px; border: 1px solid var(--glass-border); background: var(--glass); fill: currentColor; }
      &[aria-pressed='true'] svg { background: var(--text); border-color: transparent; fill: var(--ink); } }
    .refresh { margin-top: var(--s4); }`,
})
export class AppsPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly router = inject(Router);
  protected readonly quick = inject(QuickActions);
  protected readonly max = QUICK_MAX;
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly start = viewChild.required<ElementRef<HTMLElement>>('start'); // where the bar rests when the page isn't scrolled
  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly injector = inject(Injector);
  private readonly rows = viewChild<ElementRef<HTMLElement>>('rows');
  /** Adding to Quick actions. It lives in the address only, so leaving that address is all it takes to stop. */
  protected readonly add = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('add') === '1')), { requireSync: true });
  protected readonly all = signal<AppEntry[]>([]);
  protected readonly query = signal('');
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly offline = computed(() => this.conn.state() !== 'online');
  /** The laptop is really being asked, not only waited for. */
  protected readonly reading = computed(() => this.loading() && !this.offline());
  protected readonly icons = signal<Record<string, string | null>>({});
  protected readonly stuck = signal(false);
  private readonly firstRow = signal(0); // roughly the first row on screen
  // One apps.icons request at a time; a fling only reorders what is wanted, it never multiplies requests.
  private readonly iconQ = iconQueue({
    send: (appIds) => this.conn.send('apps.icons', { appIds }, ICON_MS),
    onGot: (clean) => this.icons.update((m) => ({ ...m, ...clean })),
    batch: BATCH,
  });
  protected readonly homeOnly = AWAY_HOME_ONLY;
  protected readonly away = computed(() => this.conn.state() === 'online' && isAway(this.conn));
  private lastScroll = -Infinity;
  private pressed = { id: -1, y: 0, ignore: false };
  private arrived = 0;

  private readonly found = computed(() => {
    // Rabtix's own buttons come first, and only when adding: there is nothing to open.
    const own = this.add() ? searchApps([...DISCORD], this.query()) : [];
    own.sort((a, b) => DISCORD.findIndex((d) => d.id === a.app.id) - DISCORD.findIndex((d) => d.id === b.app.id));
    return [...own, ...searchApps(this.all(), this.query())].map(({ app, ranges }) => ({ app, parts: pieces(app.name, ranges), letter: firstLetter(app.name), path: discordButton(app.id)?.path }));
  });
  protected readonly shown = computed(() => {
    const pinned = new Set(this.quick.items().map((a) => a.id));
    return this.found().map((r) => ({ ...r, pinned: pinned.has(r.app.id) }));
  });

  constructor() {
    effect(() => { this.add(); this.arrived = Date.now(); });
    // Read the list as soon as the laptop answers, and again after a lost connection if there is still nothing to show.
    effect(() => { if (this.conn.state() === 'online' && !this.away() && !untracked(this.all).length) untracked(() => void this.load(false)); });
    // Icons for the rows on screen and a little further.
    effect(() => {
      const at = this.firstRow();
      this.iconQ.want(this.found().slice(at, at + BATCH).filter((r) => !r.path).map((r) => r.app.id));
    });
    const onScroll = () => this.onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('scroll', onScroll); this.iconQ.stop(); });
  }

  private onScroll(): void {
    this.lastScroll = Date.now();
    this.stuck.set(window.scrollY > 0 && this.bar().nativeElement.getBoundingClientRect().top <= 0);
    const box = this.rows()?.nativeElement.getBoundingClientRect(), n = this.found().length;
    const row = box && n ? box.height / n : 0;
    // in steps, so a slow scroll doesn't ask on every pixel
    this.firstRow.set(box && row > 0 ? Math.max(0, Math.min(n - 1, Math.floor(-box.top / row / 6) * 6)) : 0);
  }

  protected async load(refresh: boolean): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      const list = await this.conn.send('apps.list', refresh ? { refresh: true } : undefined, LIST_MS);
      if (Array.isArray(list)) {
        this.all.set((list as unknown[]).filter((e): e is AppEntry => !!e && typeof (e as AppEntry).id === 'string' && typeof (e as AppEntry).name === 'string'));
      } else this.failed.set(true);
    } catch (e) {
      this.failed.set(true);
      if (refresh) this.session.say((e as Error).message, true);
    } finally { this.loading.set(false); }
  }

  // ----- the search field -----

  protected search(text: string): void {
    this.query.set(text);
    // once the new rows are in place: before that the page still has its old length
    afterNextRender(() => this.toStart(), { injector: this.injector });
  }

  /** Puts the first result right under the field if the page is scrolled past it. */
  private toStart(): void {
    const top = this.start().nativeElement.getBoundingClientRect().top;
    if (top < 0) window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
  }

  protected clear(): void {
    this.search('');
    const el = this.field().nativeElement;
    el.value = '';
    el.focus();
  }

  /** The keyboard's Enter: the first result, but only for something that was typed. */
  protected enter(e: Event): void {
    e.preventDefault();
    const first = this.query().trim() ? this.shown()[0] : undefined;
    if (!first) return;
    this.toStart(); // show what Enter acts on
    if (!this.add()) void this.open(first.app);
    else if (first.pinned) this.session.say(`${first.app.name} is already in Quick actions.`);
    else this.toggle(first.app);
  }

  // ----- the rows -----

  protected press(e: PointerEvent): void {
    this.pressed = { id: e.pointerId, y: window.scrollY, ignore: Date.now() - this.lastScroll < COAST_MS || Date.now() - this.arrived < ARRIVE_MS };
  }

  /** A touch that only stopped a fling, moved the list, or was the second half of a double tap on Home, is not a tap. Keyboard and screen-reader clicks have no such touch. */
  private stray(e: Event): boolean {
    if (!((e as PointerEvent).pointerId >= 0)) return false; // Chromium gives keyboard clicks -1, which the initial `pressed` also has
    return (e as PointerEvent).pointerId === this.pressed.id && (this.pressed.ignore || window.scrollY !== this.pressed.y);
  }

  protected tap(e: Event, a: AppEntry): void {
    if (this.stray(e)) return;
    if (this.add()) this.toggle(a);
    else void this.open(a);
  }

  protected pin(e: Event, a: AppEntry): void { if (!this.stray(e)) this.toggle(a); }

  /** While adding, a tap on a row must not close the keyboard: the next search follows. */
  protected keepKeyboard(e: Event): void { if (this.add()) e.preventDefault(); }

  private toggle(a: AppEntry): void {
    if (this.quick.items().some((q) => q.id === a.id)) { this.quick.remove(a.id); return; }
    if (this.quick.add({ id: a.id, name: a.name }) === 'full') { this.session.say(`Quick actions holds ${QUICK_MAX}. Remove one first.`, true); return; }
    const icon = this.icons()[a.id];
    if (icon !== undefined) this.quick.setIcons({ [a.id]: icon });
  }

  private async open(a: AppEntry): Promise<void> {
    if ((await this.session.run('apps.open', { appId: a.id }, OPEN_MS)).ok) this.session.say(`Opening ${a.name} on your laptop`);
  }

  protected done(): void {
    void this.router.navigateByUrl('/home', { replaceUrl: true }); // so Back doesn't return to adding
  }
}
