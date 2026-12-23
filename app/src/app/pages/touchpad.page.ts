import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FastLink } from '../fast-link';
import { createGestures, type PadAction } from '../gestures';
import { chunkText, createSticky, type Sticky } from '../keyboard-keys';
import { createBatcher } from '../move-batcher';
import { HomeButton } from '../home-button';
import { PageHead } from '../page-head';
import { PhoneKeyboard } from '../phone-keyboard';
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
const SIMPLE = /^[a-z0-9 ]$/;
const PAD_MIN = 160; // the pad never shrinks below this while the keyboard strip is open
const PAD_MAX = 380;
const CHROME = 230; // header, buttons, speed and toggle above/below the pad (the page scrolls past them)
const PHONE_KB_MIN = 80; // a visual-viewport shrink at least this big is the phone's own keyboard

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
  imports: [PageHead, HomeButton],
  host: { '[class.kbopen]': 'kbOpen()', '[style.--kb-bottom]': 'kbBottom()', '[style.--kbh]': 'kbh() + "px"', '[style.--padh]': 'padh()' },
  template: `
    <app-page-head section="touchpad"><app-home-button head /></app-page-head>
    <div #padEl class="pad glass" role="group" aria-label="Touchpad. Drag to move the pointer."
      (pointerdown)="padDown($event)" (pointermove)="padMove($event)" (pointerup)="padUp($event)" (pointercancel)="padCancel($event)"
      (contextmenu)="$event.preventDefault()"></div>
    <div class="btns">
      @for (b of buttons; track b.id) {
        <button class="mb btn" [attr.aria-label]="b.label + ' mouse button'" (pointerdown)="btnDown($event, b.id)" (pointerup)="btnUp($event)" (pointercancel)="btnUp($event)" (lostpointercapture)="btnUp($event)"
          (keydown)="btnKey($event, b.id, true)" (keyup)="btnKey($event, b.id, false)" (blur)="btnKeyEnd()" (contextmenu)="$event.preventDefault()">{{ b.label }}</button>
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
      <section #kbpanel class="kb glass" aria-label="Keyboard">
        <div class="kbhead">
          <textarea #kbin class="kbin" rows="1" aria-label="Type on the laptop" placeholder="Type here" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
            (input)="typed($event)" (compositionstart)="composing = true" (blur)="composing = false" (compositionend)="composed($event)" (keydown)="fieldKey($event)"></textarea>
          <button class="k kbhide" aria-label="Hide keyboard" (click)="toggleKb()">Hide</button>
        </div>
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
    :host(.kbopen) { padding-bottom: var(--kbh, 0px); }
    .pad { height: var(--padh, min(46dvh, 380px)); touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; border-radius: 20px; }
    .btns { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); margin-top: var(--s2); }
    .mb, .kbtoggle { min-height: var(--tap); font: 600 16px Barlow, sans-serif; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
    .mb { min-height: 56px; }
    .kbtoggle { width: 100%; margin-top: var(--s2); }
    .speed { display: flex; gap: var(--s2); margin-top: var(--s2); }
    .chip { flex: 1; min-height: var(--tap); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .kb { position: fixed; left: 0; right: 0; bottom: var(--kb-bottom, 0px); z-index: 30; padding: var(--s2); display: grid; gap: var(--s2); border-radius: 20px 20px 0 0; }
    /* typing: everything above the keys packs tighter, so both mouse buttons stay in view */
    :host(.kbopen) .btns { margin-top: var(--s1); }
    :host(.kbopen) .mb { min-height: var(--tap); }
    :host(.kbopen) app-page-head { margin-bottom: calc(var(--s2) * -1); }
    .kb.glass { background: linear-gradient(var(--glass-strong), var(--glass)), var(--ink); } /* solid: the page is behind it */
    .kbhead { display: flex; gap: var(--s2); align-items: stretch; }
    .kbhead .kbin { flex: 1; min-width: 0; }
    .kbhide { min-width: 64px; }
    .kbin { width: 100%; min-height: var(--tap); padding: 12px var(--s4); resize: none; box-sizing: border-box; max-height: 96px; border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 500 16px Barlow, sans-serif;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .keys { display: flex; gap: 6px; overflow-x: auto; touch-action: pan-x; scrollbar-width: none; }
    .keys .k { flex: 0 0 auto; min-width: 52px; padding: 0 12px; }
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
  protected readonly kbh = signal(0); // measured height of the open keyboard strip
  private readonly avail = signal(typeof window === 'undefined' ? 800 : (window.visualViewport?.height ?? window.innerHeight));
  protected readonly kbBottom = computed(() => (this.lift() >= PHONE_KB_MIN ? `${this.lift()}px` : 'var(--sab, 0px)'));
  protected readonly padh = computed(() => (this.kbOpen() ? `${Math.max(PAD_MIN, Math.min(PAD_MAX, this.avail() - this.kbh() - CHROME))}px` : 'min(46dvh, 380px)'));
  protected composing = false;
  private readonly padEl = viewChild<ElementRef<HTMLElement>>('padEl');
  private readonly kbpanel = viewChild<ElementRef<HTMLElement>>('kbpanel');
  protected readonly armed = signal<Sticky>({ ctrl: false, alt: false, shift: false, win: false });
  private readonly kbin = viewChild<ElementRef<HTMLTextAreaElement>>('kbin');
  private readonly sticky = createSticky();
  private readonly tracked = new Set<number>();
  private readonly held = new Map<number, 'left' | 'right'>(); // owning pointer id (-1: keyboard) -> button
  private heldLeft = () => [...this.held.values()].includes('left');
  private curT = 0;
  private gen = 0; // bumped by release(): pieces of a paste still waiting to go out are dropped
  private sendTail: Promise<unknown> | null = null; // while a long paste is still going out, later typing waits behind it
  private showT: ReturnType<typeof setTimeout> | null = null;

  private readonly batcher = createBatcher({
    send: (dx, dy) => { this.conn.sendFast({ type: 'in', k: 'move', dx, dy }); },
    speed: () => SPEEDS.find((s) => s.id === this.speed())?.k ?? 1.4,
  });

  private readonly gestures = createGestures((a: PadAction) => {
    if (a.a === 'move') { this.batcher.add(a.dx, a.dy, this.curT); return; }
    if (a.a === 'scroll') { this.conn.sendFast({ type: 'in', k: 'scroll', dx: a.dx, dy: a.dy }); return; }
    if (this.heldLeft() && ((a.a === 'click' && a.b === 'left') || a.a === 'down' || a.a === 'up')) return; // the physical Left button owns the left button: a tap or drag-start must not end it
    this.batcher.flush(); // batched moves must land before any button event
    if (a.a === 'click') void this.session.run('input.click', { b: a.b });
    else this.conn.sendFast({ type: 'in', k: 'btn', b: 'left', down: a.a === 'down' });
  });

  constructor() {
    inject(FastLink).use(inject(DestroyRef));
    const onVis = () => { if (document.visibilityState === 'hidden') this.release(); };
    document.addEventListener('visibilitychange', onVis);
    const vv = window.visualViewport;
    const onVv = () => {
      if (!vv) return;
      this.avail.set(vv.height);
      this.lift.set(this.kbOpen() ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0);
    };
    const onResize = () => {
      onVv();
      if (this.kbOpen()) { // the screen got shorter after the panel opened (the phone keyboard rose): keep the pad clear of the strip again
        if (this.showT !== null) clearTimeout(this.showT);
        this.showT = setTimeout(() => { this.showT = null; this.showPad(); }, 60);
      }
    };
    vv?.addEventListener('resize', onResize); // only a resize re-scrolls the page; a visual-viewport scroll (pinch, keyboard pan) must not fight the user
    vv?.addEventListener('scroll', onVv);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVis);
      vv?.removeEventListener('resize', onResize);
      vv?.removeEventListener('scroll', onVv);
      if (this.showT !== null) clearTimeout(this.showT);
      this.release();
    });
    const keyboard = inject(PhoneKeyboard); // Android Back puts the strip away
    effect((onCleanup) => {
      if (!this.kbOpen()) return;
      keyboard.strip.set(() => this.toggleKb());
      onCleanup(() => keyboard.strip.set(null));
    });
    // the link going down must never leave a button or a drag held on the laptop's side; and when it is up again (also after a drop the
    // laptop has not noticed yet) the laptop is told to let go of everything, so a button held by the dead connection cannot stay down
    effect(() => { this.conn.state(); untracked(() => this.release()); });
    // keep the page's bottom padding equal to the strip's real height, so the pad and the Hide button are never covered
    effect((onCleanup) => {
      const el = this.kbpanel()?.nativeElement;
      if (!el) { this.kbh.set(0); return; }
      const measure = () => this.kbh.set(el.offsetHeight);
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      onCleanup(() => ro.disconnect());
    });
  }

  /** Lets go of everything held (drag, on-screen button, modifiers) and tells the laptop; used on leave, hide and offline. */
  private release(): void {
    this.gestures.reset(); // releases a held drag (sends button up)
    this.batcher.stop();
    this.tracked.clear();
    for (const b of new Set(this.held.values())) this.conn.sendFast({ type: 'in', k: 'btn', b, down: false });
    this.held.clear();
    this.sticky.clear();
    this.syncMods();
    this.gen++;
    this.composing = false; // a composition cut short by hiding the page or a drop never ends with compositionend
    const field = this.kbin()?.nativeElement;
    if (field) field.value = '';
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
    this.batcher.flush(); // the rest of the movement goes now, not a frame after the finger lifted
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
    this.press(e.pointerId, b);
  }
  protected btnUp(e: PointerEvent): void { this.lift_(e.pointerId); }
  private press(owner: number, b: 'left' | 'right'): void {
    if (this.held.has(owner)) this.lift_(owner);
    this.batcher.flush();
    this.held.set(owner, b);
    this.conn.sendFast({ type: 'in', k: 'btn', b, down: true });
  }
  private lift_(owner: number): void {
    const b = this.held.get(owner);
    if (!b) return; // only the pointer that pressed a button may release it
    this.held.delete(owner);
    this.batcher.flush();
    this.conn.sendFast({ type: 'in', k: 'btn', b, down: false });
  }
  /** Keyboard users: Enter or Space on a focused Left/Right button presses it, releasing on key up or blur. */
  protected btnKey(e: KeyboardEvent, b: 'left' | 'right', down: boolean): void {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (down) { if (!e.repeat && !this.held.has(-1)) this.press(-1, b); } else this.lift_(-1);
  }
  protected btnKeyEnd(): void { this.lift_(-1); }

  // ---- speed ----
  protected setSpeed(id: SpeedId): void {
    this.speed.set(id);
    try { localStorage.setItem(SPEED_KEY, id); } catch { /* not remembered */ }
  }

  // ---- keyboard ----
  protected toggleKb(): void {
    const open = !this.kbOpen();
    this.kbOpen.set(open);
    if (!open) { this.composing = false; this.lift.set(0); this.sticky.clear(); this.syncMods(); return; }
    setTimeout(() => {
      this.kbin()?.nativeElement.focus({ preventScroll: true });
      this.showPad();
    }, 0);
  }
  /** On a short screen the strip would cover the pad's lower part: scroll the page just enough that PAD_MIN px of pad stay clear above the strip. */
  private showPad(): void {
    const pad = this.padEl()?.nativeElement, kb = this.kbpanel()?.nativeElement;
    if (!pad || !kb) return;
    try {
      window.scrollTo?.(0, 0);
      const over = pad.getBoundingClientRect().top + PAD_MIN - kb.getBoundingClientRect().top;
      if (over > 0) window.scrollBy?.(0, over);
    } catch { /* not scrollable here */ }
  }
  private syncMods(): void { this.armed.set({ ...this.sticky.state }); }
  protected tapMod(m: keyof Sticky): void { this.sticky.tap(m); this.syncMods(); }

  /** One call per committed input: while an IME is composing nothing is sent or cleared; the final text goes out once on compositionend. */
  protected typed(e: Event): void {
    const el = e.target as HTMLTextAreaElement;
    if (this.composing || (e as InputEvent).isComposing) {
      // a shortcut such as Ctrl+C must not wait for the word to end: with a modifier armed one composed letter or digit goes out at once
      const low = el.value.toLowerCase();
      if (/^[a-z0-9]$/.test(low) && Object.values(this.sticky.state).some(Boolean)) {
        el.value = '';
        this.composing = false;
        this.send('input.key', { key: low, mods: this.sticky.consume() });
        this.syncMods();
        this.restartField(el); // ends the composition so the keyboard starts the next word fresh
      }
      return;
    }
    this.commit(el);
  }
  private restartField(el: HTMLTextAreaElement): void {
    try { el.blur(); el.focus({ preventScroll: true }); } catch { /* not focusable here */ }
  }
  protected composed(e: Event): void {
    this.composing = false;
    this.commit(e.target as HTMLTextAreaElement); // a trailing input event (Safari) then finds the field empty and sends nothing
  }
  private commit(el: HTMLTextAreaElement): void {
    const text = el.value;
    el.value = '';
    if (!text) return;
    const mods = this.sticky.consume();
    this.syncMods();
    const low = text.toLowerCase();
    if (mods.length && SIMPLE.test(low)) { this.send('input.key', { key: low === ' ' ? 'Space' : low, mods }); return; }
    const pieces = chunkText(text);
    if (pieces.length === 1) { this.send('input.text', { text: pieces[0] }); return; }
    // a long paste goes out one piece at a time, each after the laptop answered the one before (a flood would hit its queue limit)
    const gen = this.gen;
    this.chain(async () => { for (const piece of pieces) { if (gen !== this.gen) break; if (!(await this.session.run('input.text', { text: piece })).ok) break; } });
  }
  /** Sends now, or behind a long paste that is still going out, so the order the user typed in is kept. */
  private send(cmd: string, args: Record<string, unknown>): void {
    const gen = this.gen;
    if (this.sendTail) this.chain(async () => { if (gen === this.gen) await this.session.run(cmd, args); });
    else void this.session.run(cmd, args);
  }
  private chain(job: () => Promise<void>): void {
    const mine: Promise<unknown> = (this.sendTail ?? Promise.resolve()).then(job).finally(() => { if (this.sendTail === mine) this.sendTail = null; });
    this.sendTail = mine;
  }
  protected fieldKey(e: KeyboardEvent): void {
    if (e.isComposing || this.composing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); this.key('Enter'); }
    else if (e.key === 'Backspace' && !(e.target as HTMLTextAreaElement).value) { e.preventDefault(); this.key('Backspace'); }
  }

  protected key(key: string): void {
    this.commitPending(); // a word still being composed goes out first, so the key never overtakes it
    const mods = this.sticky.consume();
    this.syncMods();
    this.send('input.key', mods.length ? { key, mods } : { key });
  }
  /** Ends a composition in progress: blurring and focusing again makes the IME commit its word. */
  private commitPending(): void {
    const el = this.kbin()?.nativeElement;
    if (!el || !this.composing) return;
    this.restartField(el); // normally fires compositionend, which sends the word through composed()
    this.composing = false;
    if (el.value) this.commit(el); // the keyboard did not commit by itself: send what is in the field
  }
}
