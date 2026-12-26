import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FAST_LINK_NATIVE } from '../fast-link';
import { CONNECTION, Session } from '../session';
import { TouchpadPage } from './touchpad.page';

type Ev = { id?: number; x?: number; y?: number; t: number; primary?: boolean };

describe('TouchpadPage', () => {
  const state = signal<string>('online');
  const features = signal<string[] | null>(['follow']);
  let send: ReturnType<typeof vi.fn>;
  let sendFast: ReturnType<typeof vi.fn>;
  let log: string[]; // ONE timeline for send and sendFast

  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); // held upright
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    log = [];
    send = vi.fn(async (cmd: string, a?: { b?: string }) => { log.push(cmd === 'input.click' ? `click-${a?.b}` : cmd); return {}; });
    sendFast = vi.fn((m: { k: string; b?: string; down?: boolean }) => { log.push(m.k === 'btn' ? `btn-${m.b}-${m.down ? 'down' : 'up'}` : m.k); return true; });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, features, send, sendFast, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  function render() {
    const f = TestBed.createComponent(TouchpadPage);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const pad = el.querySelector('.pad') as HTMLElement;
    (pad as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
    (pad as unknown as { releasePointerCapture: unknown }).releasePointerCapture = vi.fn();
    return { f, el, pad, session: TestBed.inject(Session) };
  }
  function fire(target: Element, type: string, e: Ev): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(ev, {
      pointerId: { value: e.id ?? 1 }, clientX: { value: e.x ?? 0 }, clientY: { value: e.y ?? 0 },
      isPrimary: { value: e.primary ?? (e.id ?? 1) === 1 }, timeStamp: { value: e.t },
    });
    target.dispatchEvent(ev);
    return ev;
  }
  const calls = (name: string) => send.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
  const fast = (k: string) => sendFast.mock.calls.map((c) => c[0]).filter((m) => m.k === k);
  const sumMove = () => fast('move').reduce((a, m) => [a[0] + m.dx, a[1] + m.dy], [0, 0]);
  const tick = () => vi.advanceTimersByTimeAsync(40);
  async function tap(pad: Element, t0: number, id = 1) {
    fire(pad, 'pointerdown', { id, x: 50, y: 50, t: t0 });
    fire(pad, 'pointerup', { id, x: 50, y: 50, t: t0 + 60 });
    await tick();
  }
  async function drag(pad: Element, t0: number, id = 1) {
    fire(pad, 'pointerdown', { id, x: 50, y: 50, t: t0 });
    for (let i = 1; i <= 10; i++) fire(pad, 'pointermove', { id, x: 50 + i * 2, y: 50, t: t0 + i * 30 });
    fire(pad, 'pointerup', { id, x: 70, y: 50, t: t0 + 330 });
    await tick();
  }

  it('a one-finger drag sends summed move deltas equal to the speed-scaled movement (Normal 1.4x)', async () => {
    const { pad } = render();
    await drag(pad, 1000);
    const [dx, dy] = sumMove();
    expect(dx).toBe(28);
    expect(dy).toBe(0);
    expect(sendFast.mock.calls.every((c) => c[0].type === 'in')).toBe(true);
  });

  it('a tap sends input.click left; a two-finger tap sends right', async () => {
    const { pad } = render();
    await tap(pad, 1000);
    expect(calls('input.click')).toEqual([{ b: 'left' }]);
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 3000 });
    fire(pad, 'pointerdown', { id: 2, x: 90, y: 50, t: 3020, primary: false });
    fire(pad, 'pointerup', { id: 1, x: 50, y: 50, t: 3080 });
    fire(pad, 'pointerup', { id: 2, x: 90, y: 50, t: 3090, primary: false });
    await tick();
    expect(calls('input.click')).toEqual([{ b: 'left' }, { b: 'right' }]);
  });

  it('a two-finger vertical drag sends scroll (fingers up scroll the page down)', async () => {
    const { pad } = render();
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 200, t: 1000 });
    fire(pad, 'pointerdown', { id: 2, x: 90, y: 200, t: 1010, primary: false });
    for (let i = 1; i <= 8; i++) {
      fire(pad, 'pointermove', { id: 1, x: 50, y: 200 - i * 10, t: 1010 + i * 30 });
      fire(pad, 'pointermove', { id: 2, x: 90, y: 200 - i * 10, t: 1010 + i * 30, primary: false });
    }
    const s = fast('scroll');
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((m) => m.type === 'in' && m.dx === 0 && m.dy > 0)).toBe(true);
  });

  it('tap-then-drag still produces click, moves, button down, moves, button up in order', async () => {
    const { pad } = render();
    await tap(pad, 1000);
    sendFast.mockClear();
    send.mockClear();
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
    for (let i = 1; i <= 10; i++) fire(pad, 'pointermove', { id: 1, x: 50 + i * 4, y: 50, t: 1200 + i * 30 });
    fire(pad, 'pointerup', { id: 1, x: 90, y: 50, t: 1600 });
    await tick();
    const kinds = sendFast.mock.calls.map((c) => (c[0].k === 'btn' ? 'btn' + (c[0].down ? 'D' : 'U') : c[0].k));
    expect(kinds[0]).toBe('move');
    expect(kinds).toContain('btnD');
    expect(kinds.at(-1)).toBe('btnU');
    expect(kinds.indexOf('btnD')).toBeLessThan(kinds.lastIndexOf('move'));
  });

  it('flushes batched moves before a button message and before a click, on one timeline', async () => {
    const { pad } = render();
    await tap(pad, 1000);
    log.length = 0;
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
    fire(pad, 'pointermove', { id: 1, x: 62, y: 50, t: 1230 }); // crosses slop, drag starts: a move batch is pending
    fire(pad, 'pointermove', { id: 1, x: 80, y: 50, t: 1260 });
    fire(pad, 'pointerup', { id: 1, x: 80, y: 50, t: 1290 });
    expect(log.at(-1)).toBe('btn-left-up');
    expect(log.at(-2)).toBe('move'); // the pending batch landed before the button-up
    await tick();
    log.length = 0;
    // a drag with no button, then an instant tap: the pending move must precede the click
    fire(pad, 'pointerdown', { id: 1, x: 10, y: 10, t: 5000 });
    fire(pad, 'pointermove', { id: 1, x: 40, y: 10, t: 5030 });
    fire(pad, 'pointerup', { id: 1, x: 40, y: 10, t: 5060 });
    expect(log).toEqual(['move']); // the first movement went in the same event
    fire(pad, 'pointerdown', { id: 1, x: 40, y: 10, t: 5100 });
    fire(pad, 'pointerup', { id: 1, x: 40, y: 10, t: 5140 });
    expect(log).toEqual(['move', 'click-left']);
  });

  it('sends the first movement in the same event and the rest when the finger lifts', () => {
    const { pad } = render();
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1000 });
    fire(pad, 'pointermove', { id: 1, x: 70, y: 50, t: 1300 });
    expect(fast('move').length).toBe(1);
    fire(pad, 'pointermove', { id: 1, x: 90, y: 50, t: 1600 });
    expect(fast('move').length).toBe(1); // waits for the next frame
    fire(pad, 'pointerup', { id: 1, x: 90, y: 50, t: 1900 });
    expect(sumMove()).toEqual([56, 0]);
  });

  it('captures the pointer on down and releases it on up', () => {
    const { pad } = render();
    fire(pad, 'pointerdown', { id: 7, x: 5, y: 5, t: 100, primary: true });
    expect((pad as unknown as { setPointerCapture: ReturnType<typeof vi.fn> }).setPointerCapture).toHaveBeenCalledWith(7);
    fire(pad, 'pointerup', { id: 7, x: 5, y: 5, t: 150, primary: true });
    expect((pad as unknown as { releasePointerCapture: ReturnType<typeof vi.fn> }).releasePointerCapture).toHaveBeenCalledWith(7);
  });

  it('uses event timestamps: a slow stroke gets no acceleration even when the wall clock is far away', async () => {
    const { pad } = render();
    vi.setSystemTime(new Date('2030-01-01'));
    await drag(pad, 5); // 2 px per 30 ms: below the acceleration threshold
    expect(sumMove()[0]).toBe(28);
  });

  it('a lost lift is recovered by the next primary down; a normal tap-then-drag is not reset', async () => {
    const { pad } = render();
    // finger goes down, drags (button down), and its up is never delivered
    await tap(pad, 1000);
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
    for (let i = 1; i <= 6; i++) fire(pad, 'pointermove', { id: 1, x: 50 + i * 5, y: 50, t: 1200 + i * 30 });
    expect(fast('btn').some((m) => m.down)).toBe(true);
    sendFast.mockClear();
    send.mockClear();
    fire(pad, 'pointerdown', { id: 2, x: 40, y: 40, t: 3000, primary: true }); // new primary while 1 is tracked
    expect(fast('btn').some((m) => !m.down)).toBe(true); // the held drag was released by reset()
    fire(pad, 'pointerup', { id: 2, x: 40, y: 40, t: 3050, primary: true });
    await tick();
    expect(calls('input.click')).toEqual([{ b: 'left' }]); // the fresh tap works
  });

  it('pointercancel aborts a drag; lostpointercapture alone does not cancel anything', async () => {
    const { pad } = render();
    await tap(pad, 1000);
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
    for (let i = 1; i <= 6; i++) fire(pad, 'pointermove', { id: 1, x: 50 + i * 5, y: 50, t: 1200 + i * 30 });
    sendFast.mockClear();
    fire(pad, 'lostpointercapture', { id: 1, t: 1500 });
    expect(fast('btn')).toEqual([]);
    fire(pad, 'pointercancel', { id: 1, t: 1520 });
    expect(fast('btn').map((m) => m.down)).toEqual([false]);
    // a normal tap whose lostpointercapture follows the up still clicks
    send.mockClear();
    await tap(pad, 4000);
    fire(pad, 'lostpointercapture', { id: 1, t: 4100 });
    expect(calls('input.click')).toEqual([{ b: 'left' }]);
  });

  it('Left/Right buttons send btn down on pointerdown and up on pointerup, pointercancel and lostpointercapture', () => {
    const { el } = render();
    const [left, right] = [...el.querySelectorAll('.mb')] as HTMLElement[];
    for (const b of [left, right]) (b as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
    fire(left, 'pointerdown', { id: 3, t: 1 });
    expect(fast('btn')).toEqual([{ type: 'in', k: 'btn', b: 'left', down: true }]);
    fire(left, 'pointerup', { id: 3, t: 2 });
    expect(fast('btn').at(-1)).toEqual({ type: 'in', k: 'btn', b: 'left', down: false });
    fire(right, 'pointerdown', { id: 4, t: 3 });
    fire(right, 'pointercancel', { id: 4, t: 4 });
    expect(fast('btn').at(-1)).toEqual({ type: 'in', k: 'btn', b: 'right', down: false });
    fire(right, 'pointerdown', { id: 5, t: 5 });
    fire(right, 'lostpointercapture', { id: 5, t: 6 });
    expect(fast('btn').at(-1)).toEqual({ type: 'in', k: 'btn', b: 'right', down: false });
    const n = fast('btn').length;
    fire(right, 'pointerup', { id: 5, t: 7 }); // nothing held: no duplicate up
    expect(fast('btn').length).toBe(n);
  });

  it('speed control: radiogroup, changes the multiplier, remembered and validated', async () => {
    const { f, el, pad } = render();
    const group = el.querySelector('[role="radiogroup"]')!;
    const radios = [...group.querySelectorAll('[role="radio"]')] as HTMLButtonElement[];
    expect(radios.map((r) => r.textContent!.trim())).toEqual(['Slow', 'Normal', 'Fast']);
    expect(radios[1].getAttribute('aria-checked')).toBe('true');
    radios[2].click();
    f.detectChanges();
    expect(localStorage.getItem('touchpad-speed-v1')).toBe('fast');
    await drag(pad, 1000);
    expect(sumMove()[0]).toBe(44); // 20 px x 2.2
    // garbage -> Normal
    TestBed.resetTestingModule();
    localStorage.setItem('touchpad-speed-v1', 'banana');
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, features, send, sendFast, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }] });
    const r2 = render();
    expect(r2.el.querySelectorAll('[role="radio"]')[1].getAttribute('aria-checked')).toBe('true');
  });

  it('the Keyboard button reveals an input; each input event sends one input.text and clears the field', () => {
    const { f, el } = render();
    expect(el.querySelector('.kbin')).toBeNull();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    for (const s of ['a', 'م', '😀', 'x\ny']) {
      input.value = s;
      input.dispatchEvent(new Event('input'));
      expect(input.value).toBe('');
    }
    expect(calls('input.text')).toEqual([{ text: 'a' }, { text: 'م' }, { text: '😀' }, { text: 'x\ny' }]);
  });

  it('a long paste is chunked at 500 units without splitting a surrogate pair', async () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    const text = 'a'.repeat(499) + '😀' + 'b'.repeat(30);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await tick();
    const parts = calls('input.text').map((c) => c.text as string);
    expect(parts.join('')).toBe(text);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
  });

  it('a 5000-character paste goes out one piece at a time, each after the laptop answered the one before, and a key typed after it waits its turn', async () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    let inFlight = 0, maxInFlight = 0;
    send.mockImplementation(async (cmd: string) => {
      log.push(cmd); inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 30));
      inFlight--; return {};
    });
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    const text = 'x'.repeat(5000);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    (el.querySelector('[data-key="Enter"]') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(2000);
    expect(maxInFlight).toBe(1);
    expect(calls('input.text').map((c) => c.text as string).join('')).toBe(text);
    expect(calls('input.text').length).toBe(10);
    expect(log.filter((c) => c === 'input.key' || c === 'input.text').at(-1)).toBe('input.key');
  });

  it('leaving the page (or hiding it) mid-paste stops the remaining pieces', async () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    send.mockImplementation(async (cmd: string) => { log.push(cmd); await new Promise((r) => setTimeout(r, 30)); return {}; });
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    input.value = 'z'.repeat(5000);
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(70); // about two pieces are out
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await vi.advanceTimersByTimeAsync(2000);
    const n = calls('input.text').length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(10);
    const g = render();
    (g.el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    g.f.detectChanges();
    send.mockClear();
    const input2 = g.el.querySelector('.kbin') as HTMLTextAreaElement;
    input2.value = 'q'.repeat(5000);
    input2.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(40);
    g.f.destroy();
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls('input.text').length).toBeLessThan(10);
  });

  it('a failed piece of a long paste stops the rest', async () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    send.mockImplementation(async (cmd: string) => { log.push(cmd); if (cmd === 'input.text') throw new Error('busy'); return {}; });
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    input.value = 'y'.repeat(2000);
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(500);
    expect(calls('input.text').length).toBe(1);
  });

  it('special keys send input.key; an armed modifier applies to exactly one key', () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    const key = (k: string) => (el.querySelector(`[data-key="${k}"]`) as HTMLButtonElement).click();
    const mod = (m: string) => (el.querySelector(`[data-mod="${m}"]`) as HTMLButtonElement).click();
    key('Enter');
    mod('ctrl');
    f.detectChanges();
    expect(el.querySelector('[data-mod="ctrl"]')!.getAttribute('aria-pressed')).toBe('true');
    key('Left');
    key('Left');
    f.detectChanges();
    expect(el.querySelector('[data-mod="ctrl"]')!.getAttribute('aria-pressed')).toBe('false');
    for (const k of ['Backspace', 'Tab', 'Esc', 'Delete']) key(k);
    expect(calls('input.key')).toEqual([
      { key: 'Enter' }, { key: 'Left', mods: ['ctrl'] }, { key: 'Left' }, { key: 'Backspace' }, { key: 'Tab' }, { key: 'Esc' }, { key: 'Delete' },
    ]);
  });

  it('Ctrl armed then typing a letter sends input.key with the modifier', () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    (el.querySelector('[data-mod="ctrl"]') as HTMLButtonElement).click();
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    input.value = 'C';
    input.dispatchEvent(new Event('input'));
    expect(calls('input.key')).toEqual([{ key: 'c', mods: ['ctrl'] }]);
    expect(calls('input.text')).toEqual([]);
  });

  describe('release', () => {
    async function dragging() {
      const r = render();
      await tap(r.pad, 1000);
      fire(r.pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
      for (let i = 1; i <= 6; i++) fire(r.pad, 'pointermove', { id: 1, x: 50 + i * 5, y: 50, t: 1200 + i * 30 });
      sendFast.mockClear();
      send.mockClear();
      return r;
    }
    const released = () => send.mock.calls.filter((c) => c[0] === 'input.release').length;

    it('destroying the page releases a held drag and sends input.release', async () => {
      const { f } = await dragging();
      f.destroy();
      expect(fast('btn').map((m) => m.down)).toEqual([false]);
      expect(released()).toBe(1);
    });

    it('visibilitychange to hidden releases and clears sticky modifiers', async () => {
      const { f, el } = await dragging();
      (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
      f.detectChanges();
      (el.querySelector('[data-mod="alt"]') as HTMLButtonElement).click();
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      f.detectChanges();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      expect(fast('btn').map((m) => m.down)).toEqual([false]);
      expect(released()).toBe(1);
      expect(el.querySelector('[data-mod="alt"]')!.getAttribute('aria-pressed')).toBe('false');
    });

    it('going offline releases a held drag and a held on-screen button, and tries input.release', async () => {
      const { f, el } = await dragging();
      const left = el.querySelector('.mb') as HTMLElement;
      (left as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
      fire(left, 'pointerdown', { id: 9, t: 5000 });
      sendFast.mockClear();
      state.set('reconnecting');
      f.detectChanges();
      await tick();
      expect(fast('btn').map((m) => `${m.b}${m.down}`)).toEqual(['leftfalse']);
      expect(released()).toBe(1);
    });

    it('a failed input.release never toasts', async () => {
      const { f, session } = render();
      send.mockRejectedValue(new Error('nope'));
      f.destroy();
      await tick();
      expect(session.notice()).toBeNull();
    });
  });

  it('only the pad (and the picture beside it) has touch-action none; targets are reachable and the pad shows no program text', () => {
    const { el, pad } = render();
    expect(pad.textContent!.trim()).toBe('');
    expect(pad.classList.contains('pad')).toBe(true);
    const own = (document.head.textContent ?? '') + [...document.querySelectorAll('style')].map((s) => s.textContent).join('');
    const rules = own.split('}').filter((r) => r.includes('touch-action: none'));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.includes('.pad') || r.includes('overflow: hidden'))).toBe(true);
    expect(el.querySelector('.pad ~ *')).not.toBeNull();
  });

  it('Session.run failures toast the agent message; a refused fast send never toasts', async () => {
    const { pad, session } = render();
    sendFast.mockReturnValue(false);
    await drag(pad, 1000);
    expect(session.notice()).toBeNull();
    send.mockRejectedValueOnce(new Error('Remote input isn\'t available on this laptop.'));
    await tap(pad, 5000);
    expect(session.notice()).toEqual({ text: 'Remote input isn\'t available on this laptop.', bad: true });
  });

  describe('on-screen buttons', () => {
    function btns() {
      const r = render();
      const [left, right] = [...r.el.querySelectorAll('.mb')] as HTMLElement[];
      for (const b of [left, right]) (b as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
      return { ...r, left, right };
    }
    it('hold Left, press Right, lift Left: Right stays down until its own pointer lifts', () => {
      const { left, right } = btns();
      fire(left, 'pointerdown', { id: 3, t: 1 });
      fire(right, 'pointerdown', { id: 4, t: 2 });
      fire(left, 'pointerup', { id: 3, t: 3 });
      expect(log.slice(-3)).toEqual(['btn-left-down', 'btn-right-down', 'btn-left-up']);
      fire(left, 'pointerup', { id: 4, t: 4 }); // another pointer's lift on the wrong element still only releases its own
      expect(log.at(-1)).toBe('btn-right-up');
    });
    it('a tap on the pad while Left is held sends no click and no button-up; the page state stays consistent', async () => {
      const { pad, left } = btns();
      fire(left, 'pointerdown', { id: 3, t: 1 });
      log.length = 0;
      await tap(pad, 1000, 1);
      expect(log).toEqual([]);
      fire(left, 'pointerup', { id: 3, t: 2000 });
      expect(log).toEqual(['btn-left-up']);
    });
    it('Enter and Space on a focused button press it once and release on key up', () => {
      const { left } = btns();
      const key = (type: string, k: string, repeat = false) => { const e = new KeyboardEvent(type, { key: k, repeat, bubbles: true, cancelable: true }); left.dispatchEvent(e); };
      log.length = 0; // the release sent when the page opened
      key('keydown', 'Enter');
      key('keydown', 'Enter', true);
      key('keyup', 'Enter');
      key('keydown', ' ');
      key('keyup', ' ');
      expect(log).toEqual(['btn-left-down', 'btn-left-up', 'btn-left-down', 'btn-left-up']);
    });
  });

  describe('keyboard composition', () => {
    function open() {
      const r = render();
      (r.el.querySelector('.kbtoggle') as HTMLButtonElement).click();
      r.f.detectChanges();
      const input = r.el.querySelector('.kbin') as HTMLTextAreaElement;
      const input_ = (v: string, composing: boolean) => {
        input.value = v;
        const e = new Event('input', { bubbles: true });
        Object.defineProperty(e, 'isComposing', { value: composing });
        input.dispatchEvent(e);
      };
      return { ...r, input, input_ };
    }
    it('a composing sequence sends exactly one call with the final text', () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      for (const v of ['h', 'he', 'hel']) { input_(v, true); expect(input.value).toBe(v); }
      input.value = 'hello ';
      input.dispatchEvent(new Event('compositionend'));
      input_('', false); // Safari's trailing input event
      expect(calls('input.text')).toEqual([{ text: 'hello ' }]);
      expect(input.value).toBe('');
    });
    it('Arabic composition sends the final text once', () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('م', true); input_('مر', true);
      input.value = 'مرحبا';
      input.dispatchEvent(new Event('compositionend'));
      expect(calls('input.text')).toEqual([{ text: 'مرحبا' }]);
    });
    it('a cancelled or empty composition sends nothing', () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('h', true);
      input.value = '';
      input.dispatchEvent(new Event('compositionend'));
      expect(calls('input.text')).toEqual([]);
    });
    it('a non-composing keyboard still sends one call per input event', () => {
      const { input_ } = open();
      input_('a', false); input_('b', false);
      expect(calls('input.text')).toEqual([{ text: 'a' }, { text: 'b' }]);
    });
    it('an armed modifier with one committed letter or space becomes input.key', () => {
      const { f, el, input_ } = open();
      (el.querySelector('[data-mod="ctrl"]') as HTMLButtonElement).click();
      input_(' ', false);
      f.detectChanges();
      expect(calls('input.key')).toEqual([{ key: 'Space', mods: ['ctrl'] }]);
    });
    it('Enter is ignored while composing; Backspace on an empty field sends input.key Backspace', () => {
      const { input } = open();
      const kd = (key: string, o: object = {}) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o }));
      kd('Enter', { isComposing: true });
      expect(calls('input.key')).toEqual([]);
      kd('Backspace');
      kd('Enter');
      expect(calls('input.key')).toEqual([{ key: 'Backspace' }, { key: 'Enter' }]);
      input.value = 'x';
      kd('Backspace'); // text in the field: the browser edits it
      expect(calls('input.key').length).toBe(2);
    });
  });

  describe('special keys while composing (I5)', () => {
    function open() {
      const r = render();
      (r.el.querySelector('.kbtoggle') as HTMLButtonElement).click();
      r.f.detectChanges();
      const input = r.el.querySelector('.kbin') as HTMLTextAreaElement;
      const input_ = (v: string, composing: boolean) => {
        input.value = v;
        const e = new Event('input', { bubbles: true });
        Object.defineProperty(e, 'isComposing', { value: composing });
        input.dispatchEvent(e);
      };
      return { ...r, input, input_ };
    }
    const order = () => send.mock.calls.map((c) => c[0]).filter((c) => c === 'input.text' || c === 'input.key');
    it('composing "hello" then tapping Enter sends the text first, then the key', async () => {
      const { input, input_, el } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('hello', true);
      (el.querySelector('[data-key="Enter"]') as HTMLButtonElement).click();
      await tick();
      expect(order()).toEqual(['input.text', 'input.key']);
      expect(calls('input.text')).toEqual([{ text: 'hello' }]);
      expect(calls('input.key')).toEqual([{ key: 'Enter' }]);
      expect(input.value).toBe('');
      input.dispatchEvent(new Event('compositionend')); // the keyboard's own late end must not send it again
      await tick();
      expect(calls('input.text')).toEqual([{ text: 'hello' }]);
    });
    it('when the blur makes the keyboard commit by itself the word is still sent once, before the key', async () => {
      const { input, input_, el } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('word', true);
      input.addEventListener('blur', () => { input.dispatchEvent(new Event('compositionend')); }, { once: true });
      (el.querySelector('[data-key="Tab"]') as HTMLButtonElement).click();
      await tick();
      expect(order()).toEqual(['input.text', 'input.key']);
      expect(calls('input.text')).toEqual([{ text: 'word' }]);
    });
    it('Ctrl armed and one composed letter: input.key with ctrl at once, the modifier consumed, nothing else sent at the composition end', async () => {
      const { f, input, input_, el } = open();
      (el.querySelector('[data-mod="ctrl"]') as HTMLButtonElement).click();
      input.dispatchEvent(new Event('compositionstart'));
      input_('a', true);
      f.detectChanges();
      await tick();
      expect(calls('input.key')).toEqual([{ key: 'a', mods: ['ctrl'] }]);
      expect(el.querySelector('[data-mod="ctrl"]')!.getAttribute('aria-pressed')).toBe('false');
      input.dispatchEvent(new Event('compositionend'));
      await tick();
      expect(calls('input.text')).toEqual([]);
    });
    it('without a modifier a composed letter still waits for the end of the word', async () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('a', true);
      await tick();
      expect(send.mock.calls.filter((c) => /^input\.(key|text)$/.test(c[0])).length).toBe(0);
    });
    it('composing and then the page being hidden resets composing: the next typed text is sent', async () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('he', true);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      expect(input.value).toBe('');
      input_('x', false);
      await tick();
      expect(calls('input.text')).toEqual([{ text: 'x' }]);
    });
    it('a blur resets composing', async () => {
      const { input, input_ } = open();
      input.dispatchEvent(new Event('compositionstart'));
      input_('he', true);
      input.dispatchEvent(new Event('blur'));
      input_('y', false);
      await tick();
      expect(calls('input.text')).toEqual([{ text: 'y' }]);
    });
  });

  describe('connection online release (C1c)', () => {
    it('rendering while online, and coming back online after a drop, each send input.release; going offline sends one too', async () => {
      const { f } = render();
      await tick();
      const n = () => send.mock.calls.filter((c) => c[0] === 'input.release').length;
      expect(n()).toBe(1);
      state.set('reconnecting'); f.detectChanges(); await tick();
      const afterDrop = n();
      state.set('online'); f.detectChanges(); await tick();
      expect(n()).toBe(afterDrop + 1);
    });
  });

  describe('keyboard strip layout', () => {
    afterEach(() => { delete (window as { visualViewport?: unknown }).visualViewport; vi.restoreAllMocks(); });
    function fakeVv(height: number) {
      const vv = Object.assign(new EventTarget(), { height, offsetTop: 0 });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      return vv;
    }
    const kbBottom = (el: HTMLElement) => el.style.getPropertyValue('--kb-bottom');

    it('the closed bar is a real button; open, the drawer holds the field, every key and Hide, and Hide closes it', () => {
      const { f, el } = render();
      const bar = el.querySelector('.kbtoggle') as HTMLButtonElement;
      expect(bar.textContent!.trim()).toBe('Keyboard, pull up');
      expect(bar.getAttribute('aria-expanded')).toBe('false');
      bar.click();
      f.detectChanges();
      expect(el.querySelector('.kb .kbin')).not.toBeNull();
      expect([...el.querySelectorAll('.kb .keys .k')].slice(0, 4).map((k) => k.textContent!.trim())).toEqual(['Ctrl', 'Alt', 'Shift', 'Win']);
      expect(el.querySelectorAll('.kb .keys .k').length).toBe(17);
      const hide = el.querySelector('.kb .kbhide') as HTMLButtonElement;
      expect(hide.getAttribute('aria-expanded')).toBe('true');
      hide.click();
      f.detectChanges();
      expect(el.querySelector('.kbin')).toBeNull();
    });

    it('pulling the bar up opens the drawer and pulling down closes it; a small wobble does nothing', () => {
      const { f, el } = render();
      const pull = (on: string, from: number, to: number) => {
        const t = el.querySelector(on)!;
        fire(t, 'pointerdown', { id: 7, y: from, t: 1 });
        fire(t, 'pointerup', { id: 7, y: to, t: 2 });
        f.detectChanges();
      };
      pull('.kbtoggle', 700, 690);
      expect(el.querySelector('.kbin')).toBeNull();
      pull('.kbtoggle', 700, 600);
      expect(el.querySelector('.kbin')).not.toBeNull();
      pull('.grip', 400, 500);
      expect(el.querySelector('.kbin')).toBeNull();
    });

    it('the speed choice is tucked behind a button beside the title', () => {
      const { f, el } = render();
      const btn = el.querySelector('app-page-head .speedbtn') as HTMLButtonElement;
      const pop = el.querySelector('.pop') as HTMLElement;
      expect(pop.hidden).toBe(true);
      btn.click();
      f.detectChanges();
      expect(pop.hidden).toBe(false);
      (pop.querySelectorAll('[role="radio"]')[0] as HTMLButtonElement).click();
      f.detectChanges();
      expect(pop.hidden).toBe(true);
      expect(btn.textContent!.trim()).toBe('Slow');
    });

    it('the strip sits above the safe area, and rises with the phone keyboard (visualViewport resize)', () => {
      const vv = fakeVv(800);
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      const { f, el } = render();
      (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
      f.detectChanges();
      expect(kbBottom(el)).toContain('--sab');
      vv.height = 480;
      vv.dispatchEvent(new Event('resize'));
      f.detectChanges();
      expect(kbBottom(el)).toBe('320px');
      vv.height = 800;
      vv.dispatchEvent(new Event('resize'));
      f.detectChanges();
      expect(kbBottom(el)).toContain('--sab');
    });

    it('the strip is one scrolling row of keys that are at least 48 px, every control outside the pad too', () => {
      render();
      const css = [...document.querySelectorAll('style')].map((x) => x.textContent).join('');
      const rule = (sel: string, decl: string) => new RegExp(`${sel}(?![\\w-])[^{]*\\{[^}]*${decl}`).test(css);
      expect(rule('\\.keys', 'overflow-x: auto')).toBe(true);
      expect(rule('\\.k', 'min-height: var\\(--tap\\)')).toBe(true);
      expect(rule('\\.mb', 'min-height: 56px')).toBe(true);
      expect(rule('\\.chip', 'min-height: var\\(--tap\\)')).toBe(true);
      expect(rule('\\.kbin', 'min-height: var\\(--tap\\)')).toBe(true);
      expect(rule('\\.kb', 'padding: 0 var\\(--s2\\) var\\(--kb-bottom')).toBe(true);
    });
  });

  describe("sideways, the laptop's screen beside the pad", () => {
    let sideways = false, turned: () => void = () => {};
    const turn = (on: boolean) => { sideways = on; turned(); };
    const pic = (x = 100) => ({ jpeg: 'data:image/jpeg;base64,AAAA', w: 400, h: 200, pointer: { x, y: 50 }, at: 1 });
    beforeEach(() => {
      sideways = true; features.set(['follow']);
      vi.stubGlobal('matchMedia', () => ({ get matches() { return sideways; }, addEventListener: (_: string, fn: () => void) => { turned = fn; }, removeEventListener: () => {} }));
      send.mockImplementation(async (cmd: string) => { log.push(cmd); return cmd === 'screen.peek' ? pic() : {}; });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('upright there is only a note; turned, the picture and pointer show beside the pad; turned back, it stops', async () => {
      sideways = false;
      const { f, el } = render();
      await tick();
      expect(el.querySelector('.turn')!.textContent).toContain('sideways');
      expect(calls('screen.peek').length).toBe(0);
      const pad = el.querySelector('.pad');
      turn(true); f.detectChanges();
      await tick(); f.detectChanges();
      expect(calls('screen.peek')[0]).toMatchObject({ follow: true });
      expect(el.querySelector('.turn')).toBeNull();
      expect(el.querySelector<HTMLImageElement>('app-pad-screen img')!.src).toContain('AAAA');
      expect(el.querySelector('app-pad-screen .ptr')).not.toBeNull();
      expect(el.querySelector('.pad')).toBe(pad); // the same pad: a finger on it is not lost
      turn(false); f.detectChanges();
      const n = calls('screen.peek').length;
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls('screen.peek').length).toBe(n);
      f.destroy();
    });
    it('touching the picture never moves the pointer', async () => {
      const { f, el } = render();
      await tick(); f.detectChanges();
      sendFast.mockClear();
      const p = el.querySelector<HTMLElement>('app-pad-screen')!;
      fire(p, 'pointerdown', { x: 5, y: 5, t: 20_000 }); fire(p, 'pointermove', { x: 60, y: 60, t: 20_050 }); fire(p, 'pointerup', { x: 60, y: 60, t: 20_100 });
      await vi.advanceTimersByTimeAsync(100);
      expect(sendFast).not.toHaveBeenCalled();
      f.destroy();
    });
    it('rests when the pad is left alone and hurries when it is touched; never two pictures at once', async () => {
      const { f, pad } = render();
      await vi.advanceTimersByTimeAsync(6000);
      const rested = calls('screen.peek').length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls('screen.peek').length - rested).toBeLessThanOrEqual(5);
      const before = calls('screen.peek').length;
      let answer = (_: unknown) => {};
      send.mockImplementation((cmd: string) => (cmd === 'screen.peek' ? new Promise((r) => { log.push(cmd); answer = r; }) : Promise.resolve({})));
      fire(pad, 'pointerdown', { x: 5, y: 5, t: 20_000 });
      await vi.advanceTimersByTimeAsync(5);
      expect(calls('screen.peek').length).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls('screen.peek').length).toBe(before + 1);
      answer(pic());
      await vi.advanceTimersByTimeAsync(60);
      expect(calls('screen.peek').length).toBe(before + 2);
      f.destroy();
    });
    it('says why there is no picture and tries again; an older laptop program is never asked', async () => {
      send.mockImplementation((cmd: string) => (cmd === 'screen.peek' ? Promise.reject(new Error('The laptop may be locked.')) : Promise.resolve({})));
      const { f, el } = render();
      await tick(); f.detectChanges();
      const say = () => el.querySelector('app-pad-screen .say')!.textContent;
      expect(say()).toContain('may be locked');
      const n = calls('screen.peek').length;
      await vi.advanceTimersByTimeAsync(2100);
      expect(calls('screen.peek').length).toBe(n + 1);
      features.set([]); f.detectChanges();
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls('screen.peek').length).toBe(n + 1);
      expect(say()).toContain('Update Rabtix on your laptop');
      f.destroy();
    });
  });
});

describe('TouchpadPage Wi-Fi', () => {
  it('keeps Wi-Fi awake while the page is open', async () => {
    const hold = vi.fn(async () => ({ held: true })), release = vi.fn(async () => ({ held: false }));
    TestBed.configureTestingModule({
      providers: [provideRouter([]),
        { provide: CONNECTION, useValue: { state: signal('online'), features: signal(null), send: vi.fn(async () => []), sendFast: vi.fn(() => true), stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } },
        { provide: FAST_LINK_NATIVE, useValue: { link: { hold, release }, app: { addListener: async () => ({ remove: async () => {} }) } } }],
    });
    const f = TestBed.createComponent(TouchpadPage);
    f.detectChanges();
    TestBed.tick();
    expect(hold).toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    f.destroy();
    expect(release).toHaveBeenCalled();
  });
});
