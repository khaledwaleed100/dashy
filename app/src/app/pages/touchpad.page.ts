import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FastLink } from '../fast-link';
import { createGestures, type PadAction } from '../gestures';
import { chunkText, createSticky, type Sticky } from '../keyboard-keys';
import { createBatcher } from '../move-batcher';
import { HomeButton } from '../home-button';
import { PadScreen } from '../pad-screen';
import { PageHead } from '../page-head';
import { PhoneKeyboard } from '../phone-keyboard';
import { Session } from '../session';
import { mediaQuery, onPageVisible } from '../page-visible';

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
const PHONE_KB_MIN = 80; // a visual-viewport shrink at least this big is the phone's own keyboard
const PULL = 24; // px a finger travels on the bar to pull the drawer up or down

function loadSpeed(): SpeedId {
  try {
    const v = localStorage.getItem(SPEED_KEY);
    const hit = SPEEDS.find((s) => s.id === v);
    if (hit) return hit.id;
  } catch { /* fall through */ }
  return 'normal';
}

const SIDEWAYS = '(orientation: landscape) and (min-width: 560px)'; // also in app.scss; the width: an upright phone with its keyboard up can be wider than high

@Component({
  selector: 'app-touchpad-page',
  imports: [PageHead, HomeButton, PadScreen],
  host: { '[class.wide]': 'wide()', '[class.kbopen]': 'kbOpen()', '[style.--kb-bottom]': 'kbBottom()', '[attr.data-link]': 'conn.state()', '(keydown.escape)': 'speedOpen.set(false)' },
  template: `
    <app-page-head section="touchpad">
      <button class="chip speedbtn" [attr.aria-expanded]="speedOpen()" [attr.aria-label]="'Pointer speed: ' + speedLabel()" (click)="speedOpen.set(!speedOpen())">{{ speedLabel() }}</button>
      <app-home-button head />
    </app-page-head>
    <div class="pop glass" [hidden]="!speedOpen()">
      <div class="speed" role="radiogroup" aria-label="Pointer speed">
        @for (s of speeds; track s.id) {
          <button class="chip" role="radio" [attr.aria-checked]="speed() === s.id" [class.on]="speed() === s.id" (click)="setSpeed(s.id)">{{ s.label }}</button>
        }
      </div>
      <p class="hint">Two fingers scroll or right-click. Tap, then touch again and drag to drag.</p>
    </div>
    <div class="pad glass" role="group" aria-label="Touchpad. Drag to move the pointer."
      (pointerdown)="padDown($event)" (pointermove)="padMove($event)" (pointerup)="padUp($event)" (pointercancel)="padCancel($event)"
      (contextmenu)="$event.preventDefault()"></div>
    @if (wide()) { <app-pad-screen /> }
    @else { <p class="hint turn">Turn your phone sideways to see the laptop's screen. If it doesn't turn, switch on Auto-rotate.</p> }
    <div class="btns">
      @for (b of buttons; track b.id) {
        <button class="mb btn" [attr.aria-label]="b.label + ' mouse button'" (pointerdown)="btnDown($event, b.id)" (pointerup)="btnUp($event)" (pointercancel)="btnUp($event)" (lostpointercapture)="btnUp($event)"
          (keydown)="btnKey($event, b.id, true)" (keyup)="btnKey($event, b.id, false)" (blur)="btnKeyEnd()" (contextmenu)="$event.preventDefault()">{{ b.label }}</button>
      }
    </div>
    <section class="kb glass" [class.open]="kbOpen()" aria-label="Keyboard">
      <div class="grip" aria-hidden="true" (pointerdown)="barDown($event)" (pointerup)="barUp($event)"><i></i></div>
      @if (kbOpen()) {
        <textarea #kbin class="kbin" rows="1" aria-label="Type on the laptop" placeholder="Type here" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
          (input)="typed($event)" (compositionstart)="composing = true" (blur)="composing = false" (compositionend)="composed($event)" (keydown)="fieldKey($event)"></textarea>
      }
      <button class="k kbtoggle" [class.kbhide]="kbOpen()" [attr.aria-expanded]="kbOpen()" [attr.aria-label]="kbOpen() ? 'Hide keyboard' : null"
        (pointerdown)="barDown($event)" (pointerup)="barUp($event)" (click)="barClick($event)" (contextmenu)="$event.preventDefault()">{{ kbOpen() ? 'Hide' : wide() ? 'Keyboard' : 'Keyboard, pull up' }}</button>
      @if (kbOpen()) {
        <div class="keys" (mousedown)="$event.preventDefault()">
          @for (m of mods; track m.id) {
            <button class="k mod" [attr.data-mod]="m.id" [attr.aria-pressed]="armed()[m.id]" [class.on]="armed()[m.id]" (click)="tapMod(m.id)">{{ m.label }}</button>
          }
          @for (k of keys; track k.id) {
            <button class="k" [attr.data-key]="k.id" [attr.aria-label]="k.aria" (click)="key(k.id)">{{ k.label }}</button>
          }
        </div>
      }
    </section>`,
  styles: `
    /* one screen, never scrolled: the pad takes whatever height the rest leaves */
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; position: relative; }
    app-page-head { flex: none; margin-bottom: var(--s2); }
    .speedbtn { flex: none; min-width: 72px; padding: 0 var(--s3); }
    .pop { position: absolute; z-index: 31; top: 56px; left: 0; right: 0; padding: var(--s3); border-radius: 20px; }
    .pop[hidden] { display: none; }
    .pad { flex: 1 1 0; min-height: 0; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; border-radius: 20px; }
    .turn { flex: none; margin: var(--s2) 0 0; font-size: 14px; text-align: center; }
    :host(.kbopen) .turn { display: none; } /* the pad needs the room */
    .btns { flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); margin-top: var(--s2); }
    .mb { min-height: 56px; font: 600 16px Barlow, sans-serif; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
    .speed { display: flex; gap: var(--s2); }
    .speed .chip { flex: 1; }
    .chip { min-height: var(--tap); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .hint { margin-top: var(--s2); }
    /* the drawer: a bar at the bottom edge, or the field and keys */
    .kb { flex: none; margin: var(--s2) calc(var(--page-x) * -1) 0; padding: 0 var(--s2) var(--kb-bottom, 0px); border-radius: 20px 20px 0 0; border-width: 1px 0 0; }
    .kb.glass, .pop.glass { background: linear-gradient(var(--glass-strong), var(--glass)), var(--ink); } /* solid */
    .grip { grid-area: grip; height: 20px; display: grid; place-items: center; touch-action: pan-x; cursor: grab;
      i { width: 44px; height: 4px; border-radius: 4px; background: var(--dim); } }
    .kbtoggle { width: 100%; touch-action: pan-x; }
    .kb:not(.open) .kbtoggle { border: 0; background: none; font-size: 16px; }
    .kb.open { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'grip grip' 'field hide' 'keys keys'; column-gap: var(--s2); animation: kb-in 200ms var(--ease); }
    .kb.open .kbtoggle { grid-area: hide; width: auto; min-width: 64px; }
    @keyframes kb-in { from { opacity: 0; transform: translateY(24px); } }
    @media (prefers-reduced-motion: reduce) { .kb.open { animation: none; } }
    :host(.kbopen) .mb { min-height: var(--tap); }
    .kbin { grid-area: field; width: 100%; min-height: var(--tap); height: var(--tap); padding: 12px var(--s4); resize: none; box-sizing: border-box; border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 500 16px Barlow, sans-serif;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .keys { grid-area: keys; display: flex; gap: 6px; margin: var(--s2) 0; overflow-x: auto; touch-action: pan-x; scrollbar-width: none; }
    .keys .k { flex: 0 0 auto; min-width: 52px; padding: 0 12px; }
    .k { min-height: var(--tap); border-radius: 14px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer; touch-action: manipulation;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    /* sideways: the laptop's screen on the left, everything else on the right; with the keyboard open it takes the bottom */
    :host(.wide) { display: grid; grid-template: 'screen head head' auto 'screen pad pad' minmax(0, 1fr) 'screen btns kb' auto / minmax(0, 1.8fr) minmax(144px, .66fr) minmax(72px, .33fr); column-gap: var(--s2); padding-bottom: calc(var(--s2) + var(--sab)); box-sizing: border-box;
      app-pad-screen { grid-area: screen; }
      app-page-head { grid-area: head; margin-bottom: var(--s2); }
      .pad { grid-area: pad; }
      .btns { grid-area: btns; }
      .mb { min-height: var(--tap); }
      .kb { grid-area: kb; margin: 0; }
      .kb:not(.open) { margin-top: var(--s2); padding: 0; border-width: 1px; border-radius: 16px; .grip { display: none; } .kbtoggle { padding: 0; font-size: 14px; } }
      .pop { left: auto; width: min(100%, 300px); } }
    :host(.wide) ::ng-deep app-page-head h1 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } /* no room; still read out */
    :host(.wide.kbopen) { grid-template-areas: 'screen pad pad' 'kb kb kb'; grid-template-rows: minmax(0, 1fr) auto; padding-bottom: 0;
      app-page-head, .btns { display: none; }
      .kb { margin-top: var(--s2); } }`,
})
export class TouchpadPage {
  private readonly session = inject(Session);
  protected readonly conn = this.session.conn;
  protected readonly speeds = SPEEDS;
  protected readonly mods = MODS;
  protected readonly keys = KEYS;
  protected readonly buttons = [{ id: 'left' as const, label: 'Left' }, { id: 'right' as const, label: 'Right' }];
  protected readonly speed = signal<SpeedId>(loadSpeed());
  protected readonly kbOpen = signal(false);
  protected readonly lift = signal(0);
  protected readonly speedOpen = signal(false);
  protected readonly speedLabel = computed(() => SPEEDS.find((s) => s.id === this.speed())!.label);
  protected readonly wide = mediaQuery(SIDEWAYS);
  private readonly padScreen = viewChild(PadScreen);
  private barY: number | null = null; // where a finger landed on the bar
  private pulled = false; // it travelled: the click after it isn't a press
  protected readonly kbBottom = computed(() => (this.lift() >= PHONE_KB_MIN ? `${this.lift()}px` : 'var(--sab, 0px)'));
  protected composing = false;
  protected readonly armed = signal<Sticky>({ ctrl: false, alt: false, shift: false, win: false });
  private readonly kbin = viewChild<ElementRef<HTMLTextAreaElement>>('kbin');
  private readonly sticky = createSticky();
  private readonly tracked = new Set<number>();
  private readonly held = new Map<number, 'left' | 'right'>(); // owning pointer id (-1: keyboard) -> button
  private heldLeft = () => [...this.held.values()].includes('left');
  private curT = 0;
  private gen = 0; // bumped by release(): pieces of a paste still waiting to go out are dropped
  private sendTail: Promise<unknown> | null = null; // while a long paste is still going out, later typing waits behind it

  private readonly batcher = createBatcher({
    send: (dx, dy) => { if (this.conn.sendFast({ type: 'in', k: 'move', dx, dy })) this.padScreen()?.moved(dx, dy); },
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
    onPageVisible((v) => { if (!v) this.release(); });
    const vv = window.visualViewport;
    const onVv = () => {
      if (!vv) return;
      this.lift.set(this.kbOpen() ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0);
    };
    vv?.addEventListener('resize', onVv);
    vv?.addEventListener('scroll', onVv);
    inject(DestroyRef).onDestroy(() => {
      vv?.removeEventListener('resize', onVv);
      vv?.removeEventListener('scroll', onVv);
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
    this.speedOpen.set(false);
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
    this.padScreen()?.used();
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
    this.padScreen()?.used();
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
    this.speedOpen.set(false);
    try { localStorage.setItem(SPEED_KEY, id); } catch { /* not remembered */ }
  }

  // ---- keyboard ----
  protected barDown(e: PointerEvent): void {
    this.barY = e.clientY;
    this.pulled = false;
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
  }
  /** Pulled up opens, pulled down closes; decided when the finger lifts, so the phone keyboard may open. */
  protected barUp(e: PointerEvent): void {
    if (this.barY === null) return;
    const up = this.barY - e.clientY;
    this.barY = null;
    if (Math.abs(up) < PULL) return;
    this.pulled = true;
    if (up > 0 !== this.kbOpen()) this.toggleKb();
  }
  protected barClick(e: MouseEvent): void {
    if (e.detail === 0 || !this.pulled) this.toggleKb();
  }
  protected toggleKb(): void {
    const open = !this.kbOpen();
    this.kbOpen.set(open);
    this.speedOpen.set(false);
    if (!open) { this.composing = false; this.lift.set(0); this.sticky.clear(); this.syncMods(); return; }
    setTimeout(() => this.kbin()?.nativeElement.focus({ preventScroll: true }), 0);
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
    this.padScreen()?.used();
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
