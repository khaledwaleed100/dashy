import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import { ScreenPage } from './screen.page';

const jpg = (n: string) => 'data:image/jpeg;base64,' + n;
const two = [{ id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true }, { id: 1, name: 'Screen 2', w: 2560, h: 1440, primary: false }];

describe('ScreenPage', () => {
  const state = signal<string>('online');
  const pairing = signal('p1');
  let send: ReturnType<typeof vi.fn>;
  let say: ReturnType<typeof vi.fn>;
  let screens: unknown;
  let replies: (() => unknown)[];
  let shot: Record<string, unknown>;
  let hidden = false;
  let n = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 15, 40, 0));
    state.set('online'); pairing.set('p1'); hidden = false; n = 0;
    screens = [two[0]];
    replies = [];
    shot = {};
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 200 });
    say = vi.fn();
    send = vi.fn((cmd: string) => {
      if (cmd === 'screen.list') return screens instanceof Error ? Promise.reject(screens) : Promise.resolve(screens);
      const next = replies.shift();
      if (next) return next();
      return Promise.resolve({ jpeg: jpg('AAA' + ++n), w: 600, h: 400, at: Date.now(), ...shot });
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([]),
        { provide: Session, useFactory: () => ({ conn: TestBed.inject(CONNECTION), pairingId: pairing, say }) },
        { provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)['clientWidth'];
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)['clientHeight'];
    vi.restoreAllMocks();
  });

  async function render() {
    const f = TestBed.createComponent(ScreenPage);
    const el = f.nativeElement as HTMLElement;
    const tick = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); f.detectChanges(); };
    f.detectChanges();
    await tick();
    const btn = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === t) as HTMLButtonElement;
    const click = async (t: string) => { btn(t).click(); await tick(); };
    const sw = () => el.querySelector('[role="switch"]') as HTMLButtonElement;
    const live = async () => { sw().click(); f.detectChanges(); await tick(); };
    const img = () => el.querySelector('img');
    return { f, el, tick, btn, click, sw, live, img };
  }
  const peeks = () => send.mock.calls.filter((c) => c[0] === 'screen.peek');
  const slow = () => {
    let res!: (v: unknown) => void, rej!: (e: Error) => void;
    const p = new Promise((a, b) => { res = a; rej = b; });
    replies.push(() => p);
    return { ok: (o: Record<string, unknown> = {}) => res({ jpeg: jpg('SLOW'), w: 600, h: 400, at: Date.now(), ...o }), fail: (m: string) => rej(new Error(m)) };
  };
  const visibility = (h: boolean) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  const pointer = (el: Element, type: string, id: number, x: number, y: number, primary = false) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    for (const [k, v] of Object.entries({ pointerId: id, clientX: x, clientY: y, isPrimary: primary })) Object.defineProperty(e, k, { value: v });
    el.dispatchEvent(e);
  };
  const pinch = (area: Element) => {
    pointer(area, 'pointerdown', 1, 130, 100, true); pointer(area, 'pointerdown', 2, 170, 100);
    pointer(area, 'pointermove', 1, 110, 100); pointer(area, 'pointermove', 2, 190, 100);
    pointer(area, 'pointerup', 1, 110, 100, true); pointer(area, 'pointerup', 2, 190, 100);
  };
  const scaleOf = (el: HTMLElement) => Number(/scale\(([\d.]+)\)/.exec(el.querySelector('img')!.style.transform)![1]);

  it('asks for nothing until Peek; Peek sends the derived maxSide with a 14 s timeout and no screenId', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400);
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    const { click, img, el } = await render();
    expect(peeks()).toHaveLength(0);
    expect(img()).toBeNull();
    await click('Peek');
    expect(peeks()[0]).toEqual(['screen.peek', { maxSide: 1200 }, 14_000]);
    expect(img()!.getAttribute('src')).toBe(jpg('AAA1'));
    expect(el.textContent).toContain('Taken at 3:40 pm');
  });

  it('keeps maxSide between 800 and 2000', async () => {
    const w = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(100);
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
    const { click } = await render();
    await click('Peek');
    w.mockReturnValue(3000);
    await click('Refresh');
    expect(peeks().map((c) => (c[1] as { maxSide: number }).maxSide)).toEqual([800, 2000]);
  });

  it('shows a skeleton while the first picture is on its way', async () => {
    const s = slow();
    const { click, el, tick } = await render();
    await click('Peek');
    expect(el.querySelector('app-skeleton')).not.toBeNull();
    s.ok(); await tick();
    expect(el.querySelector('app-skeleton')).toBeNull();
  });

  it('screen.list uses 14 s; the picker shows only for two or more screens; a pick sends screenId', async () => {
    const one = await render();
    expect(send.mock.calls[0]).toEqual(['screen.list', undefined, 14_000]);
    expect(one.el.querySelector('[role="radiogroup"]')).toBeNull();
    one.f.destroy();
    screens = two;
    const { el, click, tick } = await render();
    const radios = () => [...el.querySelectorAll('[role="radio"]')] as HTMLButtonElement[];
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await click('Peek');
    expect(peeks().at(-1)![1]).not.toHaveProperty('screenId');
    radios()[1].click(); await tick();
    expect(radios()[1].getAttribute('aria-checked')).toBe('true');
    expect(peeks().at(-1)![1]).toMatchObject({ screenId: 1 });
  });

  it('a failed screen.list only hides the picker: no toast, Peek still works', async () => {
    screens = new Error('Screen peek is not available on this laptop.');
    const { el, click, img } = await render();
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
    expect(el.textContent).not.toContain('not available');
    await click('Peek');
    expect(img()).not.toBeNull();
    expect(say).not.toHaveBeenCalled();
  });

  it('a failed peek shows the laptop\'s sentence in place, keeps the last picture and does not toast', async () => {
    const { el, click, img } = await render();
    await click('Peek');
    replies.push(() => Promise.reject(new Error("Couldn't capture the screen. The laptop may be locked.")));
    await click('Refresh');
    expect(el.textContent).toContain('The laptop may be locked.');
    expect(img()!.getAttribute('src')).toBe(jpg('AAA1'));
    expect(say).not.toHaveBeenCalled();
    await click('Refresh');
    expect(el.textContent).not.toContain('The laptop may be locked.');
  });

  it('does not render a data URL that is not a JPEG data URL', async () => {
    for (const jpeg of ['data:text/html;base64,AAAA', 'https://example.com/a.jpg', 'data:image/svg+xml;base64,AA', 7]) {
      shot = { jpeg };
      const { click, img, el, f } = await render();
      await click('Peek');
      expect(img()).toBeNull();
      expect(el.textContent).toContain("Couldn't capture the screen.");
      f.destroy();
    }
  });

  it('Live peeks 2 s after the previous one finished, never overlapping', async () => {
    const s = slow();
    const { live, tick, sw } = await render();
    await live();
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(peeks()).toHaveLength(1);
    await tick(10_000);
    expect(peeks()).toHaveLength(1);
    s.ok(); await tick();
    await tick(1999);
    expect(peeks()).toHaveLength(1);
    await tick(1);
    expect(peeks()).toHaveLength(2);
    await tick(2000);
    expect(peeks()).toHaveLength(3);
  });

  it('Live carries on after a failure', async () => {
    replies.push(() => Promise.reject(new Error('Nope.')));
    const { live, tick, el } = await render();
    await live();
    expect(el.textContent).toContain('Nope.');
    await tick(2000);
    expect(peeks()).toHaveLength(2);
    expect(el.textContent).not.toContain('Nope.');
  });

  for (const [what, stop, resume] of [
    ['the switch goes off', (p: { live: () => Promise<void> }) => p.live(), (p: { live: () => Promise<void> }) => p.live()],
    ['offline', async () => state.set('reconnecting'), async () => state.set('online')],
    ['the page is hidden', async () => visibility(true), async () => visibility(false)],
  ] as const) {
    it(`Live stops when ${what}, drops the late picture, and resumes`, async () => {
      const p = await render();
      await p.live();
      const s = slow();
      await p.tick(2000);
      expect(peeks()).toHaveLength(2);
      await stop(p); await p.tick();
      s.ok(); await p.tick();
      expect(p.img()!.getAttribute('src')).toBe(jpg('AAA1'));
      await p.tick(20_000);
      expect(peeks()).toHaveLength(2);
      await resume(p); await p.tick(2000);
      expect(peeks().length).toBeGreaterThanOrEqual(3);
    });
  }

  it('destroying the page stops Live and leaves no timer; a late picture is discarded', async () => {
    const p = await render();
    await p.live();
    await p.tick(2000);
    p.f.destroy();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(peeks()).toHaveLength(2);

    send.mockClear();
    const q = await render();
    const s = slow();
    await q.live();
    q.f.destroy();
    s.ok();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(peeks()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pinching zooms; a new picture of the same size keeps the zoom; a new size resets it', async () => {
    const { el, click } = await render();
    await click('Peek');
    const area = el.querySelector('.area')!;
    pinch(area);
    await click('Refresh');
    expect(scaleOf(el)).toBeCloseTo(2, 5);
    shot = { w: 800, h: 400 };
    await click('Refresh');
    expect(scaleOf(el)).toBe(1);
  });

  it('choosing another screen resets the zoom even when the size is the same', async () => {
    screens = two;
    const { el, click, tick } = await render();
    await click('Peek');
    pinch(el.querySelector('.area')!);
    (el.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click();
    await tick();
    expect(scaleOf(el)).toBe(1);
  });

  it('a screen picked while a peek is in flight discards that picture and then asks for the new one', async () => {
    screens = two;
    const s = slow();
    const { el, click, tick, img } = await render();
    await click('Peek');
    (el.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click();
    await tick();
    expect(peeks()).toHaveLength(1);
    s.ok(); await tick();
    expect(peeks()).toHaveLength(2);
    expect(peeks()[1][1]).toMatchObject({ screenId: 1 });
    expect(img()!.getAttribute('src')).toBe(jpg('AAA1'));
  });

  it('a lost lift is forgotten at the next primary touch', async () => {
    const { el, click, tick } = await render();
    await click('Peek');
    const area = el.querySelector('.area')!;
    pointer(area, 'pointerdown', 1, 130, 100, true); // never lifted
    pointer(area, 'pointerdown', 5, 150, 100, true);
    pointer(area, 'pointermove', 5, 190, 100, true);
    await tick();
    expect(scaleOf(el)).toBe(1);
  });

  it('only the picture area with a picture takes over touch', async () => {
    const { el, click } = await render();
    expect(el.querySelector('.area')!.classList.contains('has')).toBe(false);
    await click('Peek');
    expect(el.querySelector('.area')!.classList.contains('has')).toBe(true);
  });

  it('Save hands one JPEG to the share sheet, once', async () => {
    let done!: () => void;
    const share = vi.fn((_: { files: File[] }) => new Promise<void>((r) => { done = r; }));
    Object.assign(navigator, { share, canShare: () => true });
    try {
      shot = { jpeg: jpg('/9j/') };
      const { click } = await render();
      await click('Peek');
      await click('Save');
      await click('Save');
      expect(share).toHaveBeenCalledTimes(1);
      const file = share.mock.calls[0][0].files[0];
      expect(file.type).toBe('image/jpeg');
      expect(file.size).toBe(3);
      expect(file.name).toMatch(/^screen-2026-12-22-15-40-00\.jpg$/);
      done();
    } finally {
      delete (navigator as unknown as Record<string, unknown>)['share'];
      delete (navigator as unknown as Record<string, unknown>)['canShare'];
    }
  });

  it('offline: says so and disables Peek', async () => {
    state.set('reconnecting');
    const { el, btn } = await render();
    expect(btn('Peek').disabled).toBe(true);
    expect(el.textContent).toContain('Connect to your laptop');
    expect(send).not.toHaveBeenCalled();
  });

  it('another laptop clears the picture and the screens', async () => {
    screens = two;
    const { click, img, tick, el } = await render();
    await click('Peek');
    screens = [two[0]];
    pairing.set('p2'); await tick(); await tick();
    expect(img()).toBeNull();
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
  });
});
