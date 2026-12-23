import { ApplicationRef, Component, DestroyRef, ElementRef, Injectable, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import {
  CUBE, DRAG_FLOOR, DRAG_GAIN, GONE_SLACK, MAX_DPR, PULL_FLOOR, PULL_LIMIT, REST, SLOW_CUBE, SPRINGS, TAP_SLOP, TINY,
  drawCubes, goneTarget, houseCells, makeGrid, openingPath, pullToRadius, type CubeColours, type CubeGeometry,
} from './cubes';
import { reducedMotion } from './motion';
import { PhoneKeyboard } from './phone-keyboard';
import { Sheets } from './sheet';

const STEP = 1000 / 60; // the springs are written per frame of a 60 Hz screen
const MAX_STEPS = 3; // a very late frame jumps no further than this
const LONGEST = 700; // ms: going Home never takes longer
const LATE = 25; // ms between frames: one was missed
const HOUSE_UNIT = 5.4; // one cube of the standing house, as in drawCubes

/**
 * The clip-path that shows only what openingPath() cuts out. Home lies over the page and is clipped, so the page itself is never
 * touched or drawn again. A second outline of the screen turns the even-odd hole inside out.
 */
export function insideOf(path: string, w: number, h: number): string {
  if (!path) return '';
  const hole = 'polygon(evenodd,';
  if (!path.startsWith(hole)) return 'none'; // the page is gone: all of Home shows
  return `${hole}0 0,${w}px 0,${w}px ${h}px,0 ${h}px,0 0,${path.slice(hole.length)}`;
}

/** Where the cubes start: the house on show. */
type House = { box(): DOMRect; pull(): number; head(): boolean };
type Run = {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; grid: CubeGeometry; colours: CubeColours;
  mode: 'drag' | 'back' | 'gone' | 'landing';
  pull: number; speed: number; target: number;
  from: number; last: number; rest: number; // times: the start of leaving, the last frame, and what is left of a step
  built: boolean; // Home has had a frame to be made in
  frames: number; late: number; clip: string;
};

/** Going Home: draws Home over the page, seen through a hole that opens from the house, then makes it the page. One run at a time. */
@Injectable({ providedIn: 'root' })
export class GoHome {
  private readonly router = inject(Router);
  private readonly keyboard = inject(PhoneKeyboard);
  private readonly app = inject(ApplicationRef);
  private readonly _shown = signal(false);
  /** Home must be rendered, though it isn't the page (yet). */
  readonly shown = this._shown.asReadonly();
  private readonly _leaving = signal(false);
  /** On the way Home: presses no longer count. */
  readonly leaving = this._leaving.asReadonly();
  /** The rendered Home, given by the app shell. */
  layer: () => HTMLElement | undefined = () => undefined;
  house: House | null = null;
  private run: Run | null = null;
  private going: Promise<void> | null = null;
  private arrived: (() => void) | null = null;
  private raf = 0;
  private grabbed = REST; // the pull when the finger landed
  private cube = CUBE;
  private sheet: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null; // kept between runs: making one costs a frame
  private grid = makeGrid(0, 0, 0, 0);

  constructor() {
    // the page changes for another reason: stop here
    this.router.events.subscribe((e) => {
      if (this.run && (e instanceof NavigationStart || e instanceof NavigationEnd) && !(this.run.mode === 'landing' && e.url === '/home')) this.end();
    });
    const sheets = inject(Sheets);
    effect(() => { if (sheets.openCount() > 0) untracked(() => this.end()); });
  }

  /** Goes Home from any page. Resolves once Home is the page, or something else has taken over. */
  start(): Promise<void> {
    if (this.going) return this.going;
    if (this.router.url.split(/[?#]/)[0] === '/home') return Promise.resolve();
    this._leaving.set(true);
    const going = this.going = new Promise<void>((r) => { this.arrived = r; });
    this.keyboard.close();
    if (document.visibilityState === 'hidden' || !this.begin()) { void this.land(); return going; }
    const run = this.run!;
    run.mode = 'gone';
    run.target = goneTarget(run.grid);
    run.last = run.from = 0;
    this.wake();
    return going;
  }

  /** A finger is on the house. */
  grab(): void {
    if (this.going) return;
    this.grabbed = this.run?.pull ?? this.house?.pull() ?? REST;
    if (!this.begin()) return;
    this.run!.mode = 'drag';
    this.run!.target = Math.max(DRAG_FLOOR, this.grabbed);
    this.wake();
  }

  /** The finger is `up` px above where it landed. */
  drag(up: number): void {
    if (this.run?.mode !== 'drag') return;
    this.run.target = Math.max(DRAG_FLOOR, this.grabbed + up * DRAG_GAIN);
    this.wake();
  }

  /** The finger lifted `up` px above where it landed: far enough goes Home (also when nothing moved with it), else the page comes back. */
  drop(up: number): void {
    if (this.grabbed + up * DRAG_GAIN > PULL_LIMIT) { void this.start(); return; }
    this.cancel();
  }

  /** The finger was taken away, or the house is going: the page comes back, however far it was pulled. */
  cancel(): void {
    this.grabbed = REST;
    if (this.run?.mode !== 'drag') return;
    this.run.mode = 'back';
    this.run.target = this.house?.pull() ?? REST;
    this.wake();
  }

  private begin(): boolean {
    if (this.run) return true;
    if (reducedMotion()) return false;
    if (!this.sheet) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      canvas.className = 'cubes';
      canvas.setAttribute('aria-hidden', 'true');
      this.sheet = { canvas, ctx };
    }
    const { canvas, ctx } = this.sheet;
    const pull = this.house?.pull() ?? REST;
    this.run = {
      canvas, ctx, grid: this.grid, colours: this.colours(), mode: 'back',
      pull, speed: 0, target: pull, from: 0, last: 0, rest: 0, built: false, frames: 0, late: 0, clip: '',
    };
    this.fit();
    document.body.appendChild(canvas);
    window.addEventListener('resize', this.fit);
    document.addEventListener('visibilitychange', this.hidden);
    this._shown.set(true);
    return true;
  }

  private colours(): CubeColours {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string) => css.getPropertyValue(name).trim() || '#000000';
    const fade = v('--house-fade'), fadeClear = `${fade.slice(0, 7)}00`; // #rrggbb or #rrggbbaa
    // a house in the page's header has no fade under it
    return { accent: v('--mint'), accent2: v('--sky'), ink: v('--text'), fade: this.house?.head() ? fadeClear : fade, fadeClear };
  }

  /** The canvas and its cells for this screen; again when the phone turns. */
  private readonly fit = () => {
    const run = this.run;
    if (!run) return;
    const w = document.documentElement.clientWidth || window.innerWidth, h = window.innerHeight;
    const box = this.house?.box();
    const cx = box?.width ? box.left + box.width / 2 : w / 2;
    const cy = box?.height ? Math.min(h, Math.max(0, box.top + box.height / 2)) : h - 44;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const g = this.grid;
    if (g.w !== w || g.h !== h || g.cx !== cx || g.cy !== cy || g.cube !== this.cube) this.grid = makeGrid(w, h, cx, cy, this.cube);
    run.grid = this.grid;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (run.canvas.width !== pw || run.canvas.height !== ph) {
      run.canvas.width = pw;
      run.canvas.height = ph;
      run.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (run.mode === 'gone') run.target = goneTarget(run.grid);
    if (run.mode !== 'landing') { this.paint(run); this.wake(); }
  };

  private readonly hidden = () => {
    if (document.visibilityState !== 'hidden' || !this.run) return;
    if (this.run.mode === 'gone') void this.land(); // no frames come while hidden
    else if (this.run.mode !== 'landing') this.end();
  };

  private wake(): void { if (!this.raf) this.raf = requestAnimationFrame(this.frame); }

  private readonly frame = (now: number) => {
    this.raf = 0;
    const run = this.run;
    if (!run || run.mode === 'landing') return;
    if (!run.built) { run.built = true; this.wake(); return; } // Home is made in this frame: move from the next, without a jump
    const gap = run.last ? now - run.last : STEP;
    if (run.mode === 'gone' && run.last) { run.frames++; if (gap > LATE) run.late++; }
    if (!run.from) run.from = now;
    run.last = now;

    const { k, d } = SPRINGS[run.mode];
    run.rest = Math.min(run.rest + gap, MAX_STEPS * STEP);
    for (; run.rest >= STEP - 0.5; run.rest -= STEP) {
      run.speed = (run.speed + (run.target - run.pull) * k) * d;
      run.pull = Math.max(PULL_FLOOR, run.pull + run.speed);
    }
    run.rest = Math.max(0, run.rest);

    const left = Math.abs(run.target - run.pull);
    if (run.mode === 'gone' && (left < GONE_SLACK || now - run.from >= LONGEST - STEP)) { void this.land(); return; }
    const still = left < 0.3 && Math.abs(run.speed) < 0.3;
    if (still && run.mode === 'back') { this.end(); return; }
    this.paint(run);
    if (still) { run.last = 0; run.rest = 0; } // a finger that holds still costs nothing
    else this.wake();
  };

  private paint(run: Run): void {
    const { grid } = run;
    const pull = run.pull + run.speed * (run.rest / STEP); // between two steps on a fast screen
    drawCubes(run.ctx, grid, pull, run.colours);
    this.clip(run, insideOf(openingPath(grid.w, grid.h, grid.cx, grid.cy, pullToRadius(pull), grid.cube), grid.w, grid.h));
  }

  private clip(run: Run, clip: string): void {
    const layer = this.layer();
    if (!layer || (clip === run.clip && layer.style.clipPath)) return;
    run.clip = clip;
    layer.style.clipPath = clip;
  }

  /** Home covers the page: make it the page. */
  private async land(): Promise<void> {
    const run = this.run, going = this.going;
    if (run) {
      run.mode = 'landing';
      this.clip(run, 'none');
      run.canvas.remove();
      if (run.frames >= 5 && run.late > run.frames * 0.2) this.cube = SLOW_CUBE;
    }
    await this.router.navigateByUrl('/home').catch(() => false);
    if (this.run !== run || this.going !== going) return; // something else took over
    this.app.tick(); // in the same frame as the old page going
    if (this.router.url.split(/[?#]/)[0] === '/home') {
      window.scrollTo(0, 0);
      this.layer()?.querySelector<HTMLElement>('main')?.focus({ preventScroll: true }); // the pressed button is gone
    }
    this.end();
  }

  /** Clears everything, whatever was going on. */
  private end(): void {
    const { run, arrived } = this;
    this.grabbed = REST;
    if (!run && !this.going) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.run = this.going = this.arrived = null;
    if (run) {
      run.ctx.clearRect(0, 0, run.grid.w, run.grid.h);
      run.canvas.remove();
      const layer = this.layer();
      if (layer) layer.style.clipPath = '';
      window.removeEventListener('resize', this.fit);
      document.removeEventListener('visibilitychange', this.hidden);
    }
    this._shown.set(false);
    this._leaving.set(false);
    arrived?.();
  }
}

const HALF = HOUSE_UNIT / 2, SIDE = HOUSE_UNIT - 0.8;
const HOUSE_PATH = houseCells().map(([x, y]) => `M${+(x * HOUSE_UNIT - HALF).toFixed(2)} ${+(y * HOUSE_UNIT - HALF).toFixed(2)}h${SIDE}v${SIDE}h-${SIDE}z`).join('');

/** The pixel house: at the bottom centre of every page but Home, or in the header of the Touchpad. Press it or pull it up. */
@Component({
  selector: 'app-home-button',
  host: { '[class.head]': 'head()', '[class.small]': 'small()', '[class.away]': 'away()', '[class.moving]': 'go.shown()' },
  template: `
    @if (!head()) { <div class="fade"></div> }
    <button #button type="button" aria-label="Home" [style.touch-action]="head() ? null : 'none'" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="lost($event)" (lostpointercapture)="lost($event)"
      (click)="click($event)" (contextmenu)="$event.preventDefault()">
      <svg viewBox="-25 -22 50 44" width="50" height="44" aria-hidden="true"><path [attr.d]="path" /></svg>
    </button>`,
  styles: `
    :host { position: fixed; z-index: 3; inset: auto 0 0; display: grid; justify-items: center; pointer-events: none; }
    :host(.away) { visibility: hidden; }
    .fade { position: absolute; inset: auto 0 0; height: calc(112px + var(--sab)); background: linear-gradient(transparent, var(--house-fade) 60px); }
    button { position: relative; width: 84px; height: 64px; margin: 0 0 calc(12px + var(--sab)); padding: 0; border: 0; border-radius: 20px; background: none; display: grid; place-items: center; cursor: pointer;
      pointer-events: auto; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: -2px; } }
    svg { display: block; fill: var(--mint); transition: transform 220ms var(--ease); }
    :host(.small) svg, :host(.head) svg { transform: scale(.588); } /* TINY of REST */
    :host(.head) { position: static; margin: -8px -8px -8px auto; }
    :host(.head) button { width: 64px; margin: 0; }
    :host(.moving) :is(svg, .fade) { opacity: 0; } /* the canvas draws them */
    @media (prefers-reduced-motion: reduce) { svg { transition: none; } }`,
})
export class HomeButton implements House {
  readonly head = input(false, { transform: (v: unknown) => v !== false && v !== undefined });
  protected readonly go = inject(GoHome);
  protected readonly path = HOUSE_PATH;
  protected readonly small = signal(false);
  private readonly sheets = inject(Sheets);
  private readonly keyboard = inject(PhoneKeyboard);
  protected readonly away = computed(() => this.sheets.openCount() > 0 || (!this.head() && this.keyboard.open()));
  private readonly button = viewChild.required<ElementRef<HTMLElement>>('button');
  private finger = -1;
  private y = 0;
  private pulled = false; // the finger travelled: the click after it isn't a press

  constructor() {
    this.go.house = this;
    // scrolling down shrinks the house, up grows it back: the page itself, or a list inside it
    const tops = new WeakMap<EventTarget, number>();
    const onScroll = (e: Event) => {
      const at = e.target === document ? document.scrollingElement ?? document.documentElement : e.target as Element;
      const top = at.scrollTop, by = top - (tops.get(at) ?? 0);
      if (Math.abs(by) < 6) return;
      tops.set(at, top);
      this.small.set(by > 0 && top > 10);
    };
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    const turns = inject(Router).events.subscribe((e) => { if (e instanceof NavigationEnd) this.small.set(false); });
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      turns.unsubscribe();
      this.go.cancel();
      if (this.go.house === this) this.go.house = null;
    });
  }

  box(): DOMRect { return this.button().nativeElement.getBoundingClientRect(); }
  pull(): number { return this.small() || this.head() ? TINY : REST; }

  protected down(e: PointerEvent): void {
    if (!e.isPrimary || e.button !== 0) return;
    this.finger = e.pointerId;
    this.y = e.clientY;
    this.pulled = false;
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
    this.go.grab();
  }
  protected move(e: PointerEvent): void {
    if (e.pointerId !== this.finger) return;
    const up = this.y - e.clientY;
    if (Math.abs(up) >= TAP_SLOP) this.pulled = true;
    if (!this.head()) this.go.drag(up);
  }
  protected up(e: PointerEvent): void {
    if (e.pointerId !== this.finger) return;
    this.finger = -1;
    if (!this.pulled) void this.go.start();
    else this.go.drop(this.head() ? 0 : this.y - e.clientY);
  }
  protected lost(e: PointerEvent): void {
    if (e.pointerId !== this.finger) return;
    this.finger = -1;
    this.pulled = true;
    this.go.cancel();
  }
  /** A tap has already started it; this is for the keyboard and screen readers. */
  protected click(e: MouseEvent): void {
    if (e.detail === 0 || !this.pulled) void this.go.start();
  }
}
