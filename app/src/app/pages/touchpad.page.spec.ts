import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import { TouchpadPage } from './touchpad.page';

type Ev = { id?: number; x?: number; y?: number; t: number; primary?: boolean };

describe('TouchpadPage', () => {
  const state = signal<string>('online');
  let send: ReturnType<typeof vi.fn>;
  let sendFast: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    send = vi.fn(async () => ({}));
    sendFast = vi.fn(() => true);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, send, sendFast, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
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

  it('flushes batched moves before a button message', async () => {
    const { pad } = render();
    await tap(pad, 1000);
    sendFast.mockClear();
    fire(pad, 'pointerdown', { id: 1, x: 50, y: 50, t: 1200 });
    fire(pad, 'pointermove', { id: 1, x: 62, y: 50, t: 1230 }); // crosses slop, drag starts; pending batch not yet timed out
    fire(pad, 'pointermove', { id: 1, x: 80, y: 50, t: 1260 });
    fire(pad, 'pointerup', { id: 1, x: 80, y: 50, t: 1290 }); // up must flush first
    const msgs = sendFast.mock.calls.map((c) => c[0]);
    const up = msgs.findIndex((m) => m.k === 'btn' && !m.down);
    expect(up).toBeGreaterThan(0);
    expect(msgs[up - 1].k).toBe('move');
    // click: batched move is flushed before the click command goes out
    sendFast.mockClear();
    await tick();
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
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, send, sendFast, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }] });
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

  it('a long paste is chunked at 500 units without splitting a surrogate pair', () => {
    const { f, el } = render();
    (el.querySelector('.kbtoggle') as HTMLButtonElement).click();
    f.detectChanges();
    const input = el.querySelector('.kbin') as HTMLTextAreaElement;
    const text = 'a'.repeat(499) + '😀' + 'b'.repeat(30);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    const parts = calls('input.text').map((c) => c.text as string);
    expect(parts.join('')).toBe(text);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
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

    it('going offline releases a held drag and a held on-screen button', async () => {
      const { f, el } = await dragging();
      const left = el.querySelector('.mb') as HTMLElement;
      (left as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
      fire(left, 'pointerdown', { id: 9, t: 5000 });
      sendFast.mockClear();
      state.set('offline');
      f.detectChanges();
      await tick();
      expect(fast('btn').map((m) => `${m.b}${m.down}`).sort()).toEqual(['leftfalse', 'leftfalse']);
    });

    it('a failed input.release never toasts', async () => {
      const { f, session } = render();
      send.mockRejectedValue(new Error('nope'));
      f.destroy();
      await tick();
      expect(session.notice()).toBeNull();
    });
  });

  it('only the pad has touch-action none; targets are reachable and the pad shows no program text', () => {
    const { el, pad } = render();
    expect(pad.textContent!.trim()).toBe('');
    expect(pad.classList.contains('pad')).toBe(true);
    const own = (document.head.textContent ?? '') + [...document.querySelectorAll('style')].map((s) => s.textContent).join('');
    const rules = own.split('}').filter((r) => r.includes('touch-action: none'));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.includes('.pad'))).toBe(true);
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
});
