import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { PageHead } from '../page-head';
import { clockTime } from '../power-util';
import { Session } from '../session';
import { Skeleton } from '../skeleton';
import { saveBlob } from '../transfers';
import { createZoom, type Size, type View } from '../zoom';

type Screen = { id: number; name: string; primary: boolean };
type Shot = { jpeg: string; w: number; h: number; at: number };

const TIMEOUT_MS = 14_000; // longer than the laptop's own 10 s limit for screen.list and screen.peek
const LIVE_MS = 2000; // from the end of one picture to the request for the next
const JPEG = /^data:image\/jpeg;base64,/;
const FAILED = "Couldn't capture the screen. The laptop may be locked.";

@Component({
  selector: 'app-screen-page',
  imports: [PageHead, Skeleton],
  template: `
    <app-page-head section="screen" />
    @if (screens().length > 1) {
      <div class="mons" role="radiogroup" aria-label="Screen">
        @for (s of screens(); track s.id) {
          <button class="chip" type="button" role="radio" [class.on]="checked() === s.id" [attr.aria-checked]="checked() === s.id" [disabled]="!online()" (click)="pick(s.id)">{{ s.name }}</button>
        }
      </div>
    }
    <div #area class="area glass" [class.has]="shot()" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="cancel($event)"
      (contextmenu)="$event.preventDefault()">
      @if (shot(); as s) {
        <img [src]="s.jpeg" alt="Your laptop's screen" draggable="false" [style.width.px]="size().w" [style.height.px]="size().h"
          [style.transform]="'translate(' + view().x + 'px, ' + view().y + 'px) scale(' + view().scale + ')'" />
      } @else if (busy()) {
        <app-skeleton class="sk" [rows]="5" />
      } @else {
        <p class="hint">Tap Peek to see your laptop's screen.</p>
      }
    </div>
    @if (shot(); as s) { <p class="hint">Taken at {{ time(s.at) }}. Pinch or double-tap to zoom.</p> }
    <p class="err" role="status">{{ error() }}</p>
    @if (!online()) { <p class="hint" role="status">Connect to your laptop to see its screen.</p> }
    <div class="act">
      <button class="btn" type="button" [disabled]="!online() || (busy() && !live())" (click)="peekNow()">{{ shot() ? 'Refresh' : 'Peek' }}</button>
      @if (shot()) { <button class="btn ghost" type="button" (click)="save()">Save</button> }
    </div>
    <button class="switch" type="button" role="switch" [attr.aria-checked]="live()" (click)="live.set(!live())">
      <span>Live, a new picture every 2 seconds</span><span class="knob" aria-hidden="true"></span>
    </button>`,
  styles: `
    :host { display: block; }
    .mons { display: flex; flex-wrap: wrap; gap: var(--s2); margin-bottom: var(--s2); }
    .chip { flex: 1; min-width: var(--tap); min-height: var(--tap); padding: 0 var(--s3); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .area { position: relative; height: min(52dvh, 460px); overflow: hidden; border-radius: 20px; display: grid; align-content: center; padding: 0; }
    .area.has { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    img { position: absolute; top: 0; left: 0; max-width: none; transform-origin: 0 0; pointer-events: none; }
    .sk { padding: var(--s4); }
    .area .hint { text-align: center; padding: var(--s4); }
    .hint { margin: var(--s2) 0 0; }
    .err { margin: var(--s2) 0 0; overflow-wrap: anywhere; &:empty { margin: 0; } }
    .act { display: flex; gap: var(--s2); margin: var(--s3) 0 var(--s2); }`,
})
export class ScreenPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly online = computed(() => this.conn.state() === 'online');
  protected readonly shot = signal<Shot | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly live = signal(false);
  protected readonly screens = signal<Screen[]>([]);
  private readonly picked = signal<number | undefined>(undefined); // undefined: the owner has not chosen, the laptop shows its primary screen
  protected readonly checked = computed(() => this.picked() ?? (this.screens().find((s) => s.primary) ?? this.screens()[0])?.id);
  protected readonly view = signal<View>({ scale: 1, x: 0, y: 0 });
  protected readonly size = signal<Size>({ w: 0, h: 0 });
  private readonly visible = signal(typeof document === 'undefined' || document.visibilityState !== 'hidden');
  private readonly area = viewChild<ElementRef<HTMLElement>>('area');

  private readonly zoom = createZoom();
  private readonly fingers = new Set<number>();
  private current: Promise<void> | null = null; // the one screen.peek that may be on its way
  private again = false; // another screen was chosen while it was on its way
  private gen = 0; // bumped when a picture on its way is no longer wanted (another screen or laptop)
  private rezoom = false; // the next picture is of another screen
  private gone = false;
  private saving = false;

  constructor() {
    const onVis = () => {
      this.visible.set(document.visibilityState !== 'hidden');
      if (document.visibilityState === 'hidden') this.drop();
    };
    document.addEventListener('visibilitychange', onVis);
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      document.removeEventListener('visibilitychange', onVis);
    });

    let pairing: string | null = null;
    effect(() => {
      const id = this.session.pairingId();
      untracked(() => {
        if (pairing !== null && id !== pairing) { // another laptop: nothing on the page is its
          this.gen++;
          this.shot.set(null); this.screens.set([]); this.picked.set(undefined); this.error.set('');
        }
        pairing = id;
      });
    });
    effect((onCleanup) => {
      this.session.pairingId();
      if (!this.online()) return;
      let alive = true;
      onCleanup(() => { alive = false; });
      untracked(() => void this.list(() => alive && !this.gone));
    });
    // Live: one loop per run. It waits for whatever is already on its way, so two requests never overlap.
    effect((onCleanup) => {
      if (!this.live() || !this.online() || !this.visible()) return;
      this.session.pairingId();
      this.picked(); // choosing a screen starts the 2 s again after its picture
      let alive = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      onCleanup(() => { alive = false; clearTimeout(timer); });
      const wanted = () => alive && !this.gone && this.conn.state() === 'online' && document.visibilityState !== 'hidden';
      const step = async () => {
        await (this.current ?? this.peek(wanted));
        if (alive && !this.gone) timer = setTimeout(() => void step(), LIVE_MS);
      };
      untracked(() => void step());
    });
    effect((onCleanup) => {
      const el = this.area()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => { this.zoom.setBox({ w: el.clientWidth, h: el.clientHeight }); this.sync(); });
      ro.observe(el);
      onCleanup(() => ro.disconnect());
    });
  }

  protected time(at: number): string { return clockTime(new Date(at)); }

  private async list(wanted: () => boolean): Promise<void> {
    let screens: Screen[] = [];
    try {
      const r = await this.conn.send('screen.list', undefined, TIMEOUT_MS);
      if (Array.isArray(r)) screens = r.filter((s): s is Screen => !!s && typeof s.id === 'number' && typeof s.name === 'string');
    } catch { /* quiet: no picker, Peek still works */ }
    if (!wanted()) return;
    this.screens.set(screens);
    const p = this.picked();
    if (p !== undefined && screens.length && !screens.some((s) => s.id === p)) { this.picked.set(undefined); this.rezoom = true; } // unplugged
  }

  protected peekNow(): void {
    if (this.current) return;
    this.error.set('');
    void this.peek(() => !this.gone);
  }

  protected pick(id: number): void {
    const changed = id !== this.checked();
    this.picked.set(id);
    if (!changed) return;
    this.gen++;
    this.rezoom = true;
    if (this.current) this.again = true;
    else if (this.shot() || this.live()) void this.peek(() => !this.gone);
  }

  /** Asks for a picture unless one is already on its way. `wanted` says whether the answer may still be shown. */
  private peek(wanted: () => boolean): Promise<void> {
    return this.current ??= this.capture(wanted).finally(() => {
      this.current = null;
      if (!this.again) return;
      this.again = false;
      if (!this.gone && this.conn.state() === 'online') void this.peek(() => !this.gone);
    });
  }

  private async capture(wanted: () => boolean): Promise<void> {
    const gen = this.gen, screenId = this.picked();
    const maxSide = Math.min(2000, Math.max(800, Math.round(window.innerWidth * (window.devicePixelRatio || 1))));
    this.busy.set(true);
    try {
      const r = (await this.conn.send('screen.peek', screenId === undefined ? { maxSide } : { screenId, maxSide }, TIMEOUT_MS)) as Partial<Shot> | null;
      if (gen !== this.gen || !wanted()) return;
      const { jpeg, w, h, at } = r ?? {};
      if (typeof jpeg !== 'string' || !JPEG.test(jpeg) || !(Number(w) > 0) || !(Number(h) > 0)) throw new Error(FAILED);
      this.show({ jpeg, w: Number(w), h: Number(h), at: typeof at === 'number' ? at : Date.now() });
      this.error.set('');
    } catch (e) {
      if (gen !== this.gen || !wanted()) return;
      this.error.set((e as Error).message || FAILED); // in place, never a toast: Live would repeat it
      if (screenId !== undefined) void this.list(() => !this.gone && gen === this.gen); // the screen may have been unplugged
    } finally {
      this.busy.set(false);
    }
  }

  // Zooming in to read something must survive Live: only a picture of another size or screen goes back to fit.
  private show(next: Shot): void {
    const prev = this.shot();
    this.shot.set(next);
    if (prev && !this.rezoom && prev.w === next.w && prev.h === next.h) return;
    this.rezoom = false;
    const el = this.area()?.nativeElement;
    this.zoom.reset({ w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }, next);
    this.sync();
  }

  private sync(): void {
    this.view.set(this.zoom.view());
    this.size.set(this.zoom.fitted());
  }

  protected down(e: PointerEvent): void {
    if (!this.shot()) return;
    e.preventDefault();
    if (e.isPrimary && this.fingers.size > 0) this.drop(); // a primary touch means every tracked id is stale (a lost lift)
    this.fingers.add(e.pointerId);
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* not capturable: events still arrive over the picture */ }
    this.zoom.pointerDown(this.point(e));
    this.sync();
  }
  protected move(e: PointerEvent): void {
    if (!this.fingers.has(e.pointerId)) return;
    this.zoom.pointerMove(this.point(e));
    this.sync();
  }
  protected up(e: PointerEvent): void {
    if (!this.fingers.delete(e.pointerId)) return;
    this.zoom.pointerUp(this.point(e));
    this.sync();
  }
  protected cancel(e: PointerEvent): void { // never lostpointercapture: it also fires after every normal up
    if (this.fingers.delete(e.pointerId)) this.zoom.pointerCancel(this.point(e));
  }
  private drop(): void { this.fingers.clear(); this.zoom.clear(); }
  private point(e: PointerEvent): { id: number; x: number; y: number; t: number } {
    const r = this.area()?.nativeElement.getBoundingClientRect();
    return { id: e.pointerId, x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0), t: e.timeStamp };
  }

  protected async save(): Promise<void> {
    const s = this.shot();
    if (!s || this.saving) return;
    this.saving = true;
    try {
      const bytes = Uint8Array.from(atob(s.jpeg.replace(JPEG, '')), (c) => c.charCodeAt(0));
      const d = new Date(s.at), p = (n: number) => String(n).padStart(2, '0');
      const name = `screen-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.jpg`;
      await saveBlob(new Blob([bytes], { type: 'image/jpeg' }), name);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') this.error.set("Couldn't save the picture. Try again.");
    } finally {
      this.saving = false;
    }
  }
}
