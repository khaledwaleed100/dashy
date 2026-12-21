import { Component, DestroyRef, computed, effect, inject, signal, viewChild, type ElementRef } from '@angular/core';
import { PageHead } from '../page-head';
import type { AppEntry } from '../protocol';
import { QuickActions, batches } from '../quick-actions';
import { longPress } from '../long-press';
import { ScrollFade } from '../scroll-fade';
import { Session } from '../session';
import { Sheet } from '../sheet';
import { Skeleton } from '../skeleton';

const LIST_MS = 20_000, ICON_MS = 20_000, BATCH = 24, ROW_PX = 104, COLS = 4, COAST_MS = 150;

@Component({
  selector: 'app-apps-page',
  imports: [PageHead, ScrollFade, Skeleton, Sheet],
  template: `
    <app-page-head section="apps" />
    <div class="bar">
      <input class="search" type="search" aria-label="Search apps" placeholder="Search apps" autocomplete="off"
        [value]="query()" (input)="query.set($any($event.target).value)" />
      <button class="btn ghost refresh" [disabled]="loading()" (click)="load(true)">Refresh</button>
    </div>
    <div #area class="scroll-area list" (scroll)="onScroll()">
      @if (loading() && !all().length) {
        <app-skeleton [rows]="6" />
      } @else if (failed() && !all().length) {
        <p class="hint" role="status">Couldn't read the program list. Check the link and tap Refresh.</p>
      } @else {
        <div #grid class="grid" (contextmenu)="$event.preventDefault()">
          @for (a of shown(); track a.id) {
            <button class="app" type="button" [attr.data-id]="a.id" [attr.aria-label]="a.name" (click)="key($event, a)" (keydown)="menuKey($event, a)">
              @if (icons()[a.id]; as src) {
                <img class="ico" [src]="src" alt="" width="48" height="48" />
              } @else {
                <span class="tile" aria-hidden="true">{{ a.name.charAt(0).toUpperCase() }}</span>
              }
              <span class="nm">{{ a.name }}</span>
            </button>
          } @empty {
            <p class="hint empty" role="status">No matching programs.</p>
          }
        </div>
      }
    </div>
    <app-sheet [(open)]="sheetOpen" [title]="picked()?.name ?? ''">
      <div class="acts">
        <button class="btn" (click)="addPicked()">Add to Quick actions</button>
        <button class="btn ghost" (click)="openPicked()">Open</button>
      </div>
    </app-sheet>`,
  styles: `
    :host { display: block; }
    .bar { display: flex; gap: var(--s2); }
    .search { flex: 1; min-width: 0; min-height: var(--tap); padding: 0 var(--s4); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 500 16px Barlow, sans-serif;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .refresh { min-height: var(--tap); padding: 0 var(--s4); }
    .list { --scroll-max: 64dvh; margin-top: var(--s3); }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--s2); touch-action: pan-y; }
    .app { display: grid; justify-items: center; align-content: start; gap: 6px; min-height: var(--tap); padding: var(--s2) 2px; border: 0; border-radius: 16px; background: none; color: var(--text); font: 500 12px/1.2 Barlow, sans-serif; cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .tile, .ico { width: 48px; height: 48px; border-radius: 14px; }
    .tile { display: grid; place-items: center; background: var(--glass-strong); font: 700 22px Barlow, sans-serif; }
    .ico { object-fit: contain; }
    .nm { max-width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-align: center; overflow-wrap: anywhere; }
    .empty { grid-column: 1 / -1; }
    .acts { display: grid; gap: var(--s2); }
    .acts .btn { min-height: var(--tap); }`,
})
export class AppsPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly quick = inject(QuickActions);
  private readonly area = viewChild<ElementRef<HTMLElement>>('area');
  private readonly grid = viewChild<ElementRef<HTMLElement>>('grid');
  protected readonly all = signal<AppEntry[]>([]);
  protected readonly query = signal('');
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly icons = signal<Record<string, string | null>>({});
  protected readonly sheetOpen = signal(false);
  protected readonly picked = signal<AppEntry | null>(null);
  private readonly scrolled = signal(0);
  private readonly asked = new Set<string>(); // ids already requested: never ask twice
  private pressed: AppEntry | null = null;
  private lastScroll = -Infinity;
  private scrollAtDown = 0;
  private coasting = false;
  private cleanup: (() => void) | null = null;

  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = q ? this.all().filter((a) => a.name.toLowerCase().includes(q)) : this.all();
    return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  });

  constructor() {
    void this.load(false);
    // Icons: the first matches of the current filter, plus whatever the scroll has reached.
    effect(() => {
      const list = this.shown(), top = this.scrolled();
      const el = this.area()?.nativeElement;
      const reach = Math.ceil(((el?.clientHeight ?? 0) + top) / ROW_PX) * COLS + COLS;
      void this.fetchIcons(list.slice(0, Math.max(BATCH, reach)).map((a) => a.id));
    });
    // One pointer handler for the whole grid; the tile under the finger is remembered on press.
    effect(() => {
      const el = this.grid()?.nativeElement;
      this.cleanup?.(); this.cleanup = null;
      if (!el) return;
      const off1 = (e: Event) => {
        this.pressed = this.entryAt(e.target);
        const top = this.area()?.nativeElement.scrollTop ?? 0;
        this.scrollAtDown = top;
        this.coasting = Date.now() - this.lastScroll < COAST_MS; // a touch that stops a fling is not a tap
      };
      el.addEventListener('pointerdown', off1);
      const off2 = longPress(el, () => { if (this.pressed) this.pick(this.pressed); }, () => {
        const moved = (this.area()?.nativeElement.scrollTop ?? 0) !== this.scrollAtDown;
        if (this.pressed && !this.coasting && !moved) void this.open(this.pressed);
      });
      this.cleanup = () => { el.removeEventListener('pointerdown', off1); off2(); };
    });
    inject(DestroyRef).onDestroy(() => this.cleanup?.());
  }

  private entryAt(t: EventTarget | null): AppEntry | null {
    const id = (t as HTMLElement | null)?.closest?.('.app')?.getAttribute('data-id');
    return this.all().find((a) => a.id === id) ?? null;
  }

  protected onScroll(): void { this.lastScroll = Date.now(); this.scrolled.set(this.area()?.nativeElement.scrollTop ?? 0); }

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

  private async fetchIcons(ids: string[]): Promise<void> {
    const need = ids.filter((id) => !this.asked.has(id));
    need.forEach((id) => this.asked.add(id));
    for (const appIds of batches(need, BATCH)) {
      try {
        const got = await this.conn.send('apps.icons', { appIds }, ICON_MS);
        if (got && typeof got === 'object') {
          const clean: Record<string, string | null> = {};
          for (const [k, v] of Object.entries(got)) clean[k] = typeof v === 'string' && v.startsWith('data:image/') ? v : null;
          this.icons.update((m) => ({ ...m, ...clean }));
        }
      } catch { /* letter tiles stay; a quiet miss */ }
    }
  }

  /** Keyboard "click" (detail 0); real taps arrive through the pointer handler. */
  protected key(e: MouseEvent, a: AppEntry): void { if (e.detail === 0) void this.open(a); }

  /** Keyboard and screen-reader route to the same sheet as a long-press: the Menu key or Shift+F10. */
  protected menuKey(e: KeyboardEvent, a: AppEntry): void {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); this.pick(a); }
  }

  protected async open(a: AppEntry): Promise<void> {
    if ((await this.session.run('apps.open', { appId: a.id })).ok) this.session.say(`Opening ${a.name} on your laptop`);
  }

  protected pick(a: AppEntry): void { this.picked.set(a); this.sheetOpen.set(true); }

  protected addPicked(): void {
    const a = this.picked();
    if (!a) return;
    const r = this.quick.add({ id: a.id, name: a.name });
    if (r === 'ok') {
      const icon = this.icons()[a.id];
      if (icon !== undefined) this.quick.setIcons({ [a.id]: icon });
      this.session.say('Added to Quick actions.');
    } else if (r === 'duplicate') this.session.say('Already in Quick actions.', true);
    else this.session.say('Quick actions holds 8. Remove one first.', true);
    this.sheetOpen.set(false);
  }

  protected openPicked(): void {
    const a = this.picked();
    this.sheetOpen.set(false);
    if (a) void this.open(a);
  }
}
