import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { isAway, lacks } from './features';
import { pageVisible } from './page-visible';
import { PointerGlide } from './pointer-glide';
import { Session } from './session';
import { ZoomPane } from './zoom-pane';

type Shot = { jpeg: string; w: number; h: number; x: number; y: number }; // x, y: the pointer, in the picture's pixels

const TIMEOUT_MS = 7000; // under the 8 s after which a silent link counts as dead: these questions never hold one open
const BUSY_MS = 40; // between pictures while the pad is in use: a new one starts almost as soon as the last arrived
const AWAY_MS = 200; // away from home: at most 5 a second, and smaller, for mobile data and the relay's free amount
const REST_MS = 1000; // and once it has been left alone, to spare both batteries
const RESTS_AFTER = 4000;
const RETRY_MS = 2000;
const JPEG = /^data:image\/jpeg;base64,/;

/** The laptop's screen beside the touchpad, with the pointer on it. Pinch or double-tap zooms; the view then goes along with the pointer. */
@Component({
  selector: 'app-pad-screen',
  host: {
    class: 'glass', '(pointerdown)': 'down($event)', '(pointermove)': 'pane.move($event)', '(pointerup)': 'pane.up($event)', '(pointercancel)': 'pane.cancel($event)',
    '(contextmenu)': '$event.preventDefault()',
  },
  template: `
    @if (shot(); as s) {
      @let v = pane.view();
      <img [src]="s.jpeg" alt="Your laptop's screen" draggable="false" [style.width.px]="pane.size().w" [style.height.px]="pane.size().h"
        [style.transform]="'translate(' + v.x + 'px, ' + v.y + 'px) scale(' + v.scale + ')'" />
      <svg class="ptr" viewBox="0 0 24 24" aria-hidden="true" [style.transform]="'translate(' + at().x + 'px, ' + at().y + 'px)'"><path d="M1 1v18l4.6-4.3 3.1 7 3.3-1.5-3-6.7H15z" /></svg>
    }
    @if (says(); as t) { <p class="say" role="status">{{ t }}</p> }`,
  styles: `
    :host { position: relative; display: block; min-width: 0; min-height: 0; overflow: hidden; border-radius: 20px; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    img { position: absolute; top: 0; left: 0; max-width: none; transform-origin: 0 0; pointer-events: none; }
    .ptr { position: absolute; top: -1px; left: -1px; width: 24px; height: 24px; overflow: visible; pointer-events: none; filter: drop-shadow(0 0 5px var(--mint)); }
    .ptr path { fill: #fff; stroke: #000; stroke-width: 1.6; stroke-linejoin: round; }
    .say { position: absolute; inset: auto var(--s3) var(--s3); margin: 0; padding: var(--s2) var(--s3); border-radius: 14px; text-align: center; color: var(--text); background: linear-gradient(var(--glass-strong), var(--glass)), var(--ink); }`,
})
export class PadScreen {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly pane = new ZoomPane(() => this.el);
  protected readonly shot = signal<Shot | null>(null);
  private readonly error = signal('');
  private readonly old = computed(() => lacks(this.conn, 'follow'));
  private readonly online = computed(() => this.conn.state() === 'online');
  private readonly visible = pageVisible();
  protected readonly says = computed(() => (this.old() ? 'Update Rabtix on your laptop to see its screen here.'
    : !this.online() ? 'Connect to your laptop to see its screen.' : this.error() || (this.shot() ? '' : 'Getting the picture…')));
  private readonly glide = new PointerGlide();
  private readonly pointer = signal<{ x: number; y: number } | null>(null); // in the picture's pixels
  private frame = 0;
  protected readonly at = computed(() => {
    const s = this.shot(), p = this.pointer(), v = this.pane.view(), f = this.pane.size();
    return s && p ? { x: v.x + (p.x / s.w) * f.w * v.scale, y: v.y + (p.y / s.h) * f.h * v.scale } : { x: 0, y: 0 };
  });
  private usedAt = Date.now();
  private hurry: (() => void) | null = null; // ends a resting wait

  constructor() {
    effect((onCleanup) => {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => this.pane.measure());
      ro.observe(this.el);
      onCleanup(() => ro.disconnect());
    });
    let pairing: string | null = null;
    effect(() => {
      const id = this.session.pairingId();
      if (pairing !== null && id !== pairing) untracked(() => this.glide.reset()); // another laptop
      pairing = id;
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
    effect((onCleanup) => {
      this.session.pairingId();
      if (!this.online() || !this.visible() || this.old()) return;
      let alive = true;
      onCleanup(() => { alive = false; this.pane.drop(); this.hurry?.(); });
      untracked(() => void this.run(() => alive));
    });
  }

  /** The pad or the keyboard is being used: pictures come as fast as they can. */
  used(): void {
    this.usedAt = Date.now();
    this.hurry?.();
  }

  /** The finger just moved the laptop's pointer by this much: show it at once, without waiting for a picture. */
  moved(dx: number, dy: number): void {
    this.glide.sent(dx, dy);
    this.animate();
  }

  // Frames run only while the pointer has somewhere to go.
  private animate(): void {
    if (this.frame) return;
    const tick = () => {
      this.frame = this.glide.step() ? requestAnimationFrame(tick) : 0;
      this.place();
    };
    this.frame = requestAnimationFrame(tick);
  }

  private place(): void {
    const s = this.shot(), p = this.glide.at(), was = this.pointer();
    this.pointer.set(p);
    // only when it moved: a part looked up by hand stays put
    if (s && p && (!was || Math.abs(was.x - p.x) / s.w > 0.002 || Math.abs(was.y - p.y) / s.h > 0.002)) this.pane.reveal(p.x / s.w, p.y / s.h);
  }

  protected down(e: PointerEvent): void { if (this.shot()) this.pane.down(e); }

  // One picture at a time: a slow Wi-Fi gives fewer of them, never a queue of old ones.
  private async run(alive: () => boolean): Promise<void> {
    while (alive()) {
      let wait = isAway(this.conn) ? AWAY_MS : BUSY_MS;
      try {
        const asked = this.glide.mark();
        const shot = await this.ask();
        if (!alive()) return;
        this.show(shot, asked);
        this.error.set('');
        if (Date.now() - this.usedAt > RESTS_AFTER) wait = REST_MS;
      } catch (e) {
        if (!alive()) return;
        this.error.set((e as Error).message);
        wait = RETRY_MS;
      }
      await new Promise<void>((done) => {
        const timer = setTimeout(done, wait);
        this.hurry = wait === REST_MS ? () => { clearTimeout(timer); done(); } : null;
      });
      this.hurry = null;
    }
  }

  private show(next: Shot, asked: number): void {
    const prev = this.shot();
    this.shot.set(next);
    // the same screen at another sharpness keeps the zoom; another screen's shape goes back to fit
    if (!prev || Math.abs(prev.w / prev.h - next.w / next.h) > 0.02) {
      this.pane.reset(next);
      this.glide.reset();
      this.pointer.set(null);
    }
    this.glide.picture(next, asked);
    this.place();
    this.animate();
  }

  private async ask(): Promise<Shot> {
    // as sharp as it is shown: zooming in asks for a finer picture
    const away = isAway(this.conn);
    const maxSide = Math.round(Math.min(away ? 900 : 2000, Math.max(800, this.el.clientWidth * (window.devicePixelRatio || 1) * this.pane.view().scale)));
    const r = (await this.conn.send('screen.peek', { follow: true, maxSide, quality: away ? 45 : 55 }, TIMEOUT_MS)) as { jpeg?: unknown; w?: unknown; h?: unknown; pointer?: { x?: unknown; y?: unknown } } | null;
    if (typeof r?.jpeg !== 'string' || !JPEG.test(r.jpeg) || !(Number(r.w) > 0) || !(Number(r.h) > 0)) throw new Error("Couldn't capture the screen. The laptop may be locked.");
    return { jpeg: r.jpeg, w: Number(r.w), h: Number(r.h), x: Number(r.pointer?.x) || 0, y: Number(r.pointer?.y) || 0 };
  }
}
