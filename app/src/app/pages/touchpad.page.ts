import { Component, DestroyRef, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { createGestures, type PadAction } from '../gestures';
import { chunkText, createSticky, type Sticky } from '../keyboard-keys';
import { createBatcher } from '../move-batcher';
import { PageHead } from '../page-head';
import { Session } from '../session';

const SPEEDS = [{ id: 'slow', label: 'Slow', k: 0.8 }, { id: 'normal', label: 'Normal', k: 1.4 }, { id: 'fast', label: 'Fast', k: 2.2 }] as const;
type SpeedId = (typeof SPEEDS)[number]['id'];
const SPEED_KEY = 'touchpad-speed-v1';
const MODS: { id: keyof Sticky; label: string }[] = [{ id: 'ctrl', label: 'Ctrl' }, { id: 'alt', label: 'Alt' }, { id: 'shift', label: 'Shift' }, { id: 'win', label: 'Win' }];
const KEYS: { id: string; label: string; aria: string }[] = [
  { id: 'Esc', label: 'Esc', aria: 'Escape' }, { id: 'Tab', label: 'Tab', aria: 'Tab' }, { id: 'Backspace', label: '⌫', aria: 'Backspace' }, { id: 'Delete', label: 'Del', aria: 'Delete' },
  { id: 'Left', label: '←', aria: 'Left arrow' }, { id: 'Up', label: '↑', aria: 'Up arrow' }, { id: 'Down', label: '↓', aria: 'Down arrow' }, { id: 'Right', label: '→', aria: 'Right arrow' },
  { id: 'Home', label: 'Home', aria: 'Home' }, { id: 'End', label: 'End', aria: 'End' }, { id: 'PageUp', label: 'PgUp', aria: 'Page up' }, { id: 'PageDown', label: 'PgDn', aria: 'Page down' },
  { id: 'Enter', label: 'Enter', aria: 'Enter' },
];
const SIMPLE = /^[a-z0-9]$/;

function loadSpeed(): SpeedId {
  try {
    const v = localStorage.getItem(SPEED_KEY);
    const hit = SPEEDS.find((s) => s.id === v);
    if (hit) return hit.id;
  } catch { /* fall through */ }
  return 'normal';
}

@Component({
  selector: 'app-touchpad-page',
  imports: [PageHead],
  host: { '[class.kbopen]': 'kbOpen()', '[style.--lift]': 'lift() + "px"' },
  template: `
    <app-page-head section="touchpad" />
    <div #padEl class="pad glass" role="group" aria-label="Touchpad. Drag to move the pointer."
      (pointerdown)="padDown($event)" (pointermove)="padMove($event)" (pointerup)="padUp($event)" (pointercancel)="padCancel($event)"
      (contextmenu)="$event.preventDefault()"></div>
    <div class="btns">
      @for (b of buttons; track b.id) {
        <button class="mb btn" [attr.aria-label]="b.label + ' mouse button'" (pointerdown)="btnDown($event, b.id)" (pointerup)="btnUp()" (pointercancel)="btnUp()" (lostpointercapture)="btnUp()" (contextmenu)="$event.preventDefault()">{{ b.label }}</button>
      }
    </div>
    <div class="speed" role="radiogroup" aria-label="Pointer speed">
      @for (s of speeds; track s.id) {
        <button class="chip" role="radio" [attr.aria-checked]="speed() === s.id" [class.on]="speed() === s.id" (click)="setSpeed(s.id)">{{ s.label }}</button>
      }
    </div>
    <button class="btn kbtoggle" [attr.aria-expanded]="kbOpen()" (click)="toggleKb()">{{ kbOpen() ? 'Hide keyboard' : 'Keyboard' }}</button>
    <p class="hint">Two fingers scroll or right-click. Tap, then touch again and drag to drag.</p>
    @if (kbOpen()) {
      <section class="kb glass" aria-label="Keyboard">
        <textarea #kbin class="kbin" rows="1" aria-label="Type on the laptop" placeholder="Type here" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
          (input)="typed($event)" (keydown.enter)="$event.preventDefault(); key('Enter')"></textarea>
        <div class="keys" (mousedown)="$event.preventDefault()">
          @for (m of mods; track m.id) {
            <button class="k mod" [attr.data-mod]="m.id" [attr.aria-pressed]="armed()[m.id]" [class.on]="armed()[m.id]" (click)="tapMod(m.id)">{{ m.label }}</button>
          }
          @for (k of keys; track k.id) {
            <button class="k" [attr.data-key]="k.id" [attr.aria-label]="k.aria" (click)="key(k.id)">{{ k.label }}</button>
          }
        </div>
      </section>
    }`,
  styles: `
    :host { display: block; }
    :host(.kbopen) { padding-bottom: 260px; }
    .pad { height: min(46dvh, 380px); touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; border-radius: 20px; }
    .btns { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); margin-top: var(--s2); }
    .mb, .kbtoggle { min-height: var(--tap); font: 600 16px Barlow, sans-serif; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
    .mb { min-height: 56px; }
    .kbtoggle { width: 100%; margin-top: var(--s2); }
    .speed { display: flex; gap: var(--s2); margin-top: var(--s2); }
    .chip { flex: 1; min-height: var(--tap); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .kb { position: fixed; left: 0; right: 0; bottom: var(--lift, 0px); z-index: 30; padding: var(--s2); display: grid; gap: var(--s2); border-radius: 20px 20px 0 0; }
    .kbin { width: 100%; min-height: var(--tap); padding: 12px var(--s4); resize: none; box-sizing: border-box; border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 500 16px Barlow, sans-serif;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .keys { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .k { min-height: var(--tap); border-radius: 14px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer; touch-action: manipulation;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }`,
})
export class TouchpadPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly speeds = SPEEDS;
  protected readonly mods = MODS;
  protected readonly keys = KEYS;
  protected readonly buttons = [{ id: 'left' as const, label: 'Left' }, { id: 'right' as const, label: 'Right' }];
  protected readonly speed = signal<SpeedId>(loadSpeed());
  protected readonly kbOpen = signal(false);
  protected readonly lift = signal(0);
  protected readonly armed = signal<Sticky>({ ctrl: false, alt: false, shift: false, win: false });
  private readonly kbin = viewChild<ElementRef<HTMLTextAreaElement>>('kbin');
  private readonly sticky = createSticky();
  private readonly tracked = new Set<number>();
  private held: 'left' | 'right' | null = null;
  private curT = 0;

  private readonly batcher = createBatcher({
    send: (dx, dy) => { this.conn.sendFast({ type: 'in', k: 'move', dx, dy }); },
    speed: () => SPEEDS.find((s) => s.id === this.speed())?.k ?? 1.4,
  });

  private readonly gestures = createGestures((a: PadAction) => {
    if (a.a === 'move') { this.batcher.add(a.dx, a.dy, this.curT); return; }
    if (a.a === 'scroll') { this.conn.sendFast({ type: 'in', k: 'scroll', dx: a.dx, dy: a.dy }); return; }
    this.batcher.flush(); // batched moves must land before any button event
    if (a.a === 'click') void this.session.run('input.click', { b: a.b });
    else this.conn.sendFast({ type: 'in', k: 'btn', b: 'left', down: a.a === 'down' });
  });

  constructor() {
    const onVis = () => { if (document.visibilityState === 'hidden') this.release(); };
    document.addEventListener('visibilitychange', onVis);
    const vv = window.visualViewport;
    const onVv = () => { if (vv) this.lift.set(this.kbOpen() ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0); };
    vv?.addEventListener('resize', onVv);
    vv?.addEventListener('scroll', onVv);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVis);
      vv?.removeEventListener('resize', onVv);
      vv?.removeEventListener('scroll', onVv);
      this.release();
    });
    // the link going down must never leave a button or a drag held on the laptop's side
    effect(() => { if (this.conn.state() !== 'online') this.release(); });
  }

  /** Lets go of everything held (drag, on-screen button, modifiers) and tells the laptop; used on leave, hide and offline. */
  private release(): void {
    this.gestures.reset(); // releases a held drag (sends button up)
    this.batcher.stop();
    this.tracked.clear();
    if (this.held) { const b = this.held; this.held = null; this.conn.sendFast({ type: 'in', k: 'btn', b, down: false }); }
    this.sticky.clear();
    this.syncMods();
    try { void Promise.resolve(this.conn.send('input.release')).catch(() => {}); } catch { /* best effort, never a toast */ }
  }

  // ---- the pad ----
  protected padDown(e: PointerEvent): void {
    e.preventDefault();
    if (e.isPrimary && this.tracked.size > 0) { this.gestures.reset(); this.tracked.clear(); } // a primary touch means every tracked id is stale (a lost lift)
    this.tracked.add(e.pointerId);
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* not capturable: events still arrive over the pad */ }
    this.feed('down', e);
  }
  protected padMove(e: PointerEvent): void { if (this.tracked.has(e.pointerId)) this.feed('move', e); }
  protected padUp(e: PointerEvent): void { this.end('up', e); }
  protected padCancel(e: PointerEvent): void { this.end('cancel', e); } // never lostpointercapture: it also fires after every normal up
  private end(type: 'up' | 'cancel', e: PointerEvent): void {
    if (!this.tracked.has(e.pointerId)) return;
    this.feed(type, e);
    this.tracked.delete(e.pointerId);
    try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
  }
  private feed(type: 'down' | 'move' | 'up' | 'cancel', e: PointerEvent): void {
    this.curT = e.timeStamp;
    this.gestures.feed({ type, id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });
  }

  // ---- on-screen buttons ----
  protected btnDown(e: PointerEvent, b: 'left' | 'right'): void {
    e.preventDefault();
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    if (this.held) this.btnUp();
    this.batcher.flush();
    this.held = b;
    this.conn.sendFast({ type: 'in', k: 'btn', b, down: true });
  }
  protected btnUp(): void {
    const b = this.held;
    if (!b) return;
    this.held = null;
    this.batcher.flush();
    this.conn.sendFast({ type: 'in', k: 'btn', b, down: false });
  }

  // ---- speed ----
  protected setSpeed(id: SpeedId): void {
    this.speed.set(id);
    try { localStorage.setItem(SPEED_KEY, id); } catch { /* not remembered */ }
  }

  // ---- keyboard ----
  protected toggleKb(): void {
    const open = !this.kbOpen();
    this.kbOpen.set(open);
    if (!open) { this.lift.set(0); this.sticky.clear(); this.syncMods(); return; }
    setTimeout(() => this.kbin()?.nativeElement.focus(), 0);
  }
  private syncMods(): void { this.armed.set({ ...this.sticky.state }); }
  protected tapMod(m: keyof Sticky): void { this.sticky.tap(m); this.syncMods(); }

  protected typed(e: Event): void {
    const el = e.target as HTMLTextAreaElement;
    const text = el.value;
    el.value = '';
    if (!text) return;
    const mods = this.sticky.consume();
    this.syncMods();
    const low = text.toLowerCase();
    if (mods.length && SIMPLE.test(low)) { void this.session.run('input.key', { key: low, mods }); return; }
    for (const piece of chunkText(text)) void this.session.run('input.text', { text: piece });
  }

  protected key(key: string): void {
    const mods = this.sticky.consume();
    this.syncMods();
    void this.session.run('input.key', mods.length ? { key, mods } : { key });
  }
}
