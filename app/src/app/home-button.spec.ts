import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';
import { Connection } from './connection';
import { REST, TINY, openingPath } from './cubes';
import { GoHome, insideOf } from './home-button';
import { PhoneKeyboard } from './phone-keyboard';
import { HOME_GRID, SECTIONS } from './sections';
import { CONNECTION } from './session';
import { Sheets } from './sheet';

const PAIRING = '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';

/** A canvas that only remembers how it was scaled. */
const fakeContext = () => {
  const gradient = { addColorStop: () => {} };
  return { globalAlpha: 1, fillStyle: '', setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(), createLinearGradient: () => gradient, createRadialGradient: () => gradient };
};

describe('the Home button', () => {
  let frames: Map<number, FrameRequestCallback>, now: number, still: boolean, ids: number;
  let sent: string[], contexts: ReturnType<typeof fakeContext>[];

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('pairing', PAIRING);
    frames = new Map(); now = 1000; ids = 0; still = false; sent = []; contexts = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { frames.set(++ids, f); return ids; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
    vi.stubGlobal('matchMedia', () => ({ matches: still }));
    vi.stubGlobal('scrollTo', vi.fn());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => { const c = fakeContext(); contexts.push(c); return c; }) as never);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: CONNECTION, useFactory: () => new Connection(() => ({ send: (m: string) => sent.push(m), close() {} }) as unknown as WebSocket) }],
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.querySelectorAll('.cubes').forEach((c) => c.remove()); });

  let f: ComponentFixture<App>, el: HTMLElement, router: Router, go: GoHome;
  async function open(url: string) {
    f = TestBed.createComponent(App);
    el = f.nativeElement;
    router = TestBed.inject(Router);
    go = TestBed.inject(GoHome);
    await router.navigateByUrl(url);
    await f.whenStable();
  }
  const button = () => el.querySelector<HTMLButtonElement>('app-home-button button');
  const canvas = () => document.querySelector('canvas.cubes');
  const homes = () => el.querySelectorAll('app-home-page').length;
  const layer = () => el.querySelector('app-home-page')?.closest<HTMLElement>('div') ?? null;
  const settle = async () => { await new Promise((r) => setTimeout(r)); await f.whenStable(); };
  /** Runs frames `gap` ms apart until none is asked for, or `most` have run. */
  async function run(most = 200, gap = 1000 / 60): Promise<number> {
    let n = 0;
    for (; n < most; n++) {
      const [next] = frames;
      if (!next) break;
      frames.delete(next[0]);
      now += gap;
      next[1](now);
    }
    await settle();
    return n;
  }
  const point = (type: string, y: number, init: PointerEventInit = {}) =>
    button()!.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientX: 100, clientY: y, ...init }));
  const clean = () => {
    expect(canvas()).toBeNull();
    expect(frames.size).toBe(0);
    expect(go.shown()).toBe(false);
    expect(go.leaving()).toBe(false);
    expect(el.querySelector('.shield')).toBeNull();
    expect(el.querySelector('.behind')).toBeNull();
    expect(layer()?.style.clipPath ?? '').toBe('');
  };

  describe('where it is', () => {
    it('is absent on Home, which shows itself once', async () => {
      await open('/home');
      expect(button()).toBeNull();
      expect(homes()).toBe(1);
      expect(layer()!.hasAttribute('inert')).toBe(false);
      expect(el.querySelectorAll('header.top').length).toBe(1);
    });

    it('is absent while pairing', async () => {
      await open('/pair?again=1');
      expect(button()).toBeNull();
      expect(homes()).toBe(0);
    });

    for (const id of HOME_GRID) {
      it(`is on ${id}, once, named Home, with no Home rendered behind it`, async () => {
        await open(SECTIONS[id].path);
        expect(el.querySelectorAll('app-home-button').length).toBe(1);
        expect(button()!.getAttribute('aria-label')).toBe('Home');
        expect(button()!.closest('app-page-head') !== null).toBe(id === 'touchpad');
        expect(homes()).toBe(0);
        clean();
      });
    }

    it('hides while a sheet or the keyboard is open', async () => {
      await open('/stats');
      const away = () => el.querySelector('app-home-button')!.classList.contains('away');
      expect(away()).toBe(false);
      const close = TestBed.inject(Sheets).register(() => {});
      await settle();
      expect(away()).toBe(true);
      close();
      await settle();
      expect(away()).toBe(false);
      TestBed.inject(PhoneKeyboard).strip.set(() => {});
      await settle();
      expect(away()).toBe(true);
    });

    it('shrinks on the way down and grows on the way up, for the page and for a list in it', async () => {
      await open('/stats');
      const list = document.createElement('div');
      el.appendChild(list);
      document.body.appendChild(el);
      const to = async (top: number) => { Object.defineProperty(list, 'scrollTop', { value: top, configurable: true }); list.dispatchEvent(new Event('scroll')); await settle(); };
      const small = () => el.querySelector('app-home-button')!.classList.contains('small');
      await to(100);
      expect(small()).toBe(true);
      await to(97); // a wobble
      expect(small()).toBe(true);
      await to(60);
      expect(small()).toBe(false);
      expect(frames.size).toBe(0);
    });
  });

  describe('going Home', () => {
    it('a press opens Home from the house and makes that same Home the page, at its top', async () => {
      await open('/stats');
      const nav = vi.spyOn(router, 'navigateByUrl');
      point('pointerdown', 700);
      await settle();
      expect(homes()).toBe(1);
      const home = layer()!;
      expect(home.classList.contains('behind')).toBe(true);
      expect(home.hasAttribute('inert')).toBe(true);
      point('pointerup', 700);
      const n = await run();
      expect(n).toBeGreaterThan(8);
      expect(n * (1000 / 60)).toBeLessThanOrEqual(700);
      expect(nav).toHaveBeenCalledOnce();
      expect(router.url).toBe('/home');
      expect(layer()).toBe(home); // not made again
      expect(home.hasAttribute('inert')).toBe(false);
      expect(homes()).toBe(1);
      expect(el.querySelector('app-stats-page')).toBeNull();
      expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
      expect(document.activeElement === home.querySelector('main') || !el.isConnected).toBe(true);
      clean();
    });

    it('Home stays unseen until the hole opens, and is whole at the end', async () => {
      await open('/stats');
      const done = go.start();
      await settle();
      const seen: string[] = [];
      for (let i = 0; i < 60 && go.leaving(); i++) { await run(1); const c = layer()?.style.clipPath; if (c && go.leaving()) seen.push(c); }
      await done;
      expect(seen[0]).toContain('evenodd');
      expect(seen.at(-1)).toBe('none');
      clean();
    });

    it('a second press, a click after the tap and Back while it moves go Home once', async () => {
      await open('/apps');
      const nav = vi.spyOn(router, 'navigateByUrl');
      point('pointerdown', 700); point('pointerup', 700); button()!.click();
      const first = go.start();
      expect(go.start()).toBe(first);
      await run(5);
      point('pointerdown', 700); point('pointerup', 700);
      void go.start();
      await run();
      await first;
      expect(nav).toHaveBeenCalledOnce();
      expect(homes()).toBe(1);
      clean();
      await go.start(); // already there
      expect(nav).toHaveBeenCalledOnce();
    });

    it('works from the keyboard, from a screen reader and from the arrow in the header', async () => {
      await open('/tasks');
      for (const press of [() => button()!.click(), () => el.querySelector<HTMLElement>('app-page-head .back')!.click()]) {
        await router.navigateByUrl('/tasks');
        await settle();
        press();
        await run();
        expect(router.url).toBe('/home');
        clean();
      }
    });

    it('starts at the Touchpad\'s own house', async () => {
      await open('/touchpad');
      button()!.click();
      await run();
      expect(router.url).toBe('/home');
      clean();
    });

    it('takes no longer than 700 ms on a slow phone, and uses bigger cubes from then on', async () => {
      await open('/stats');
      const cells = () => { const n = contexts[0].fillRect.mock.calls.length; contexts[0].fillRect.mockClear(); return n; };
      void go.start();
      const n = await run(200, 60);
      expect(n * 60).toBeLessThanOrEqual(760);
      const before = cells();
      expect(before).toBeGreaterThan(100);
      await router.navigateByUrl('/stats');
      await settle();
      void go.start();
      await run(200, 60);
      expect(router.url).toBe('/home');
      expect(cells()).toBeLessThan(before);
      expect(contexts.length).toBe(1);
      clean();
    });

    it('with reduced motion Home simply appears, for a press and for a pull', async () => {
      still = true;
      await open('/stats');
      point('pointerdown', 700); point('pointerup', 700);
      expect(canvas()).toBeNull();
      await settle();
      expect(router.url).toBe('/home');
      clean();
      await router.navigateByUrl('/stats');
      await settle();
      point('pointerdown', 700); point('pointermove', 660); point('pointerup', 660);
      await settle();
      expect(router.url).toBe('/stats');
      point('pointerdown', 700); point('pointermove', 550); point('pointerup', 550);
      await settle();
      expect(router.url).toBe('/home');
      expect(contexts.length).toBe(0);
      clean();
    });
  });

  describe('pulling', () => {
    it('a short pull puts the page back and takes Home away again', async () => {
      await open('/stats');
      const page = el.querySelector('app-stats-page');
      const nav = vi.spyOn(router, 'navigateByUrl');
      for (let i = 0; i < 2; i++) {
        point('pointerdown', 700); point('pointermove', 660);
        await run();
        expect(homes()).toBe(1);
        expect(canvas()).not.toBeNull();
        expect(frames.size).toBe(0); // a finger that holds still costs nothing
        point('pointerup', 660);
        button()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); // the browser's click after a pull
        await run();
        expect(homes()).toBe(0);
        clean();
      }
      expect(nav).not.toHaveBeenCalled();
      expect(el.querySelector('app-stats-page')).toBe(page);
    });

    it('a long pull goes Home', async () => {
      await open('/stats');
      point('pointerdown', 700); point('pointermove', 600);
      await run();
      expect(layer()!.style.clipPath).toContain('evenodd');
      point('pointerup', 600);
      await run();
      expect(router.url).toBe('/home');
      clean();
    });

    it('a pull the phone takes away puts the page back; another finger changes nothing', async () => {
      await open('/stats');
      point('pointerdown', 700); point('pointermove', 500);
      point('pointerup', 500, { pointerId: 2, isPrimary: false });
      await run();
      expect(go.leaving()).toBe(false);
      point('pointercancel', 500);
      await run();
      expect(router.url).toBe('/stats');
      expect(homes()).toBe(0);
      clean();
    });

    // pulled far, taken away, and caught again while it is still far out on its way back
    async function catchSpringingBack() {
      point('pointerdown', 700); point('pointermove', 400);
      await run(20);
      point('pointercancel', 400);
      await run(2);
      point('pointerdown', 700);
    }

    it('catching the house as it springs back and losing the finger does not go Home', async () => {
      await open('/stats');
      await catchSpringingBack();
      point('pointercancel', 700);
      await run();
      expect(router.url).toBe('/stats');
      clean();
    });

    it('nothing of that catch is remembered once the page is back', async () => {
      await open('/stats');
      await catchSpringingBack();
      point('pointermove', 950); point('pointerup', 950);
      await run();
      go.drop(0); // what a house that is going away once asked
      await run();
      expect(router.url).toBe('/stats');
      clean();
    });

    it('Back during a pull goes Home, and the finger lifting then changes nothing', async () => {
      await open('/stats');
      point('pointerdown', 700); point('pointermove', 680);
      await run(3);
      void go.start();
      await run(3);
      point('pointerup', 680);
      await run();
      expect(router.url).toBe('/home');
      clean();
    });
  });

  describe('interrupted', () => {
    for (const [what, act, url] of [
      ['another page opens', () => router.navigateByUrl('/media'), '/media'],
      ['the pairing ends', () => router.navigateByUrl('/pair?again=1'), '/pair?again=1'],
      ['a sheet opens', () => { TestBed.inject(Sheets).register(() => {}); }, '/stats'],
    ] as const) {
      it(`${what}: ends clean, without Home`, async () => {
        await open('/stats');
        const done = go.start();
        await run(6);
        expect(canvas()).not.toBeNull();
        await act();
        await settle();
        await run();
        await done;
        expect(router.url).toBe(url);
        expect(homes()).toBe(0);
        clean();
      });
    }

    it('the app goes to the background: Home at once, a pull is dropped', async () => {
      await open('/stats');
      const hide = () => { vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange')); };
      void go.start();
      await run(4);
      hide();
      await settle();
      expect(router.url).toBe('/home');
      clean();
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      await router.navigateByUrl('/stats');
      await settle();
      point('pointerdown', 700); point('pointermove', 600);
      await run(3);
      hide();
      await settle();
      expect(router.url).toBe('/stats');
      clean();
    });

    it('turning the phone mid-way still ends on Home', async () => {
      await open('/stats');
      void go.start();
      await run(6);
      vi.stubGlobal('innerWidth', 780); vi.stubGlobal('innerHeight', 360);
      window.dispatchEvent(new Event('resize'));
      expect((canvas() as HTMLCanvasElement).height).toBe(360);
      await run();
      expect(router.url).toBe('/home');
      clean();
    });

    it('sends the laptop nothing because of the change of page', async () => {
      await open('/stats');
      const conn = TestBed.inject(CONNECTION);
      localStorage.setItem('quick-actions-v1', '[{"id":"a","name":"A"}]');
      const state = conn.state();
      sent.length = 0;
      point('pointerdown', 700); point('pointermove', 660);
      await run();
      point('pointerup', 660);
      await run();
      void go.start();
      await run();
      expect(conn.state()).toBe(state);
      expect(sent).toEqual([]);
    });
  });
});

describe('insideOf', () => {
  const W = 360, H = 780, CX = 180, CY = 736;
  const inside = (path: string, x: number, y: number) => {
    const pts = path.replace('polygon(evenodd,', '').slice(0, -1).split(',').map((p) => p.trim().split(' ').map(parseFloat));
    let on = false;
    pts.forEach(([ax, ay], i) => { const [bx, by] = pts[(i + 1) % pts.length]; if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) on = !on; });
    return on;
  };
  const corners = [[1, 1], [W - 1, 1], [1, H - 1], [W - 1, H - 1]];

  it('shows a circle round the house and nothing else', () => {
    const clip = insideOf(openingPath(W, H, CX, CY, 200), W, H);
    expect(inside(clip, CX + 1, CY + 1)).toBe(true);
    expect(inside(clip, CX + 1, CY - 150)).toBe(true);
    expect(inside(clip, CX + 1, CY - 250)).toBe(false);
    for (const [x, y] of corners.slice(0, 2)) expect(inside(clip, x, y)).toBe(false);
  });
  it('shows nothing before it opens and everything once past the corners', () => {
    expect(insideOf(openingPath(W, H, CX, CY, 0), W, H)).toBe('');
    expect(insideOf(openingPath(W, H, CX, CY, 2000), W, H)).toBe('none');
  });
  it('the small house is the size of a pull of TINY', () => expect(TINY / REST).toBeCloseTo(0.588, 3));
});
