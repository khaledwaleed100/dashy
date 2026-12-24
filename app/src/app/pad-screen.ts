import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Session } from './session';

export type PadView = 'near' | 'whole';
type Shot = { jpeg: string; w: number; h: number; x: number; y: number };

const TIMEOUT_MS = 7000; // under the 8 s after which a silent link counts as dead: these questions never hold one open
const BUSY_MS = 40; // between pictures while the pad is in use: a new one starts almost as soon as the last arrived
const REST_MS = 1000; // and once it has been left alone, to spare both batteries
const RESTS_AFTER = 4000;
const RETRY_MS = 2000;
const JPEG = /^data:image\/jpeg;base64,/;

/** The laptop's screen behind the touchpad: all of it, or a readable piece that follows the pointer. */
@Component({
  selector: 'app-pad-screen',
  template: `
    @if (shot(); as s) {
      @let b = box();
      <div class="pic" [style.width.px]="b.w" [style.height.px]="b.h">
        <img [src]="s.jpeg" alt="Your laptop's screen" draggable="false" />
        <svg class="ptr" viewBox="0 0 24 24" aria-hidden="true" [style.left.%]="(s.x / s.w) * 100" [style.top.%]="(s.y / s.h) * 100"><path d="M1 1v18l4.6-4.3 3.1 7 3.3-1.5-3-6.7H15z" /></svg>
      </div>
    }
    @if (error() || !shot()) { <p class="say" role="status">{{ error() || 'Getting the picture…' }}</p> }`,
  styles: `
    :host { position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; border-radius: inherit; pointer-events: none; }
    .pic { position: relative; }
    img { display: block; width: 100%; height: 100%; }
    .ptr { position: absolute; width: 26px; height: 26px; margin: -1px 0 0 -1px; overflow: visible; filter: drop-shadow(0 0 5px var(--mint)); }
    .ptr path { fill: #fff; stroke: #000; stroke-width: 1.6; stroke-linejoin: round; }
    .say { position: absolute; inset: auto var(--s3) var(--s3); margin: 0; padding: var(--s2) var(--s3); border-radius: 14px; text-align: center; color: var(--text); background: linear-gradient(var(--glass-strong), var(--glass)), var(--ink); }`,
})
export class PadScreen {
  readonly view = input.required<PadView>();
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly shot = signal<Shot | null>(null);
  protected readonly error = signal('');
  private readonly area = signal({ w: 0, h: 0 });
  private readonly visible = signal(document.visibilityState !== 'hidden');
  protected readonly box = computed(() => {
    const s = this.shot(), a = this.area();
    if (!s) return { w: 0, h: 0 };
    const k = Math.min(a.w / s.w, a.h / s.h);
    return { w: s.w * k, h: s.h * k };
  });
  private usedAt = Date.now();
  private hurry: (() => void) | null = null; // ends a resting wait

  constructor() {
    const onVis = () => this.visible.set(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVis));
    effect((onCleanup) => {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => this.measure());
      ro.observe(this.el);
      onCleanup(() => ro.disconnect());
    });
    effect((onCleanup) => {
      this.session.pairingId();
      this.view();
      if (this.conn.state() !== 'online' || !this.visible()) return;
      let alive = true;
      onCleanup(() => { alive = false; this.hurry?.(); });
      untracked(() => void this.run(() => alive));
    });
  }

  /** The pad or the keyboard is being used: pictures come as fast as they can. */
  used(): void {
    this.usedAt = Date.now();
    this.hurry?.();
  }

  private measure(): void { this.area.set({ w: this.el.clientWidth, h: this.el.clientHeight }); }

  // One picture at a time: a slow Wi-Fi gives fewer of them, never a queue of old ones.
  private async run(alive: () => boolean): Promise<void> {
    while (alive()) {
      let wait = BUSY_MS;
      try {
        const shot = await this.ask();
        if (!alive()) return;
        this.shot.set(shot);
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

  private async ask(): Promise<Shot> {
    this.measure();
    const { w, h } = this.area(), dpr = window.devicePixelRatio || 1, near = this.view() === 'near' && w > 0 && h > 0;
    const maxSide = Math.round(Math.min(1600, Math.max(near ? Math.max(w, h) : w, 300) * dpr));
    const r = (await this.conn.send('screen.peek', { follow: true, maxSide, quality: 55, ...(near ? { near: Math.round((w / h) * 100) / 100 } : {}) }, TIMEOUT_MS)) as { jpeg?: unknown; w?: unknown; h?: unknown; pointer?: { x?: unknown; y?: unknown } } | null;
    if (typeof r?.jpeg !== 'string' || !JPEG.test(r.jpeg) || !(Number(r.w) > 0) || !(Number(r.h) > 0)) throw new Error("Couldn't capture the screen. The laptop may be locked.");
    return { jpeg: r.jpeg, w: Number(r.w), h: Number(r.h), x: Number(r.pointer?.x) || 0, y: Number(r.pointer?.y) || 0 };
  }
}
