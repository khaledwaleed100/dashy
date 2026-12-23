import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CONNECTION, Session } from '../session';
import { contrast } from '../accent';
import type { AppEntry } from '../protocol';
import { QuickActions } from '../quick-actions';
import { THEMES, applyPhotoTheme, applyTheme, type ThemeId } from '../themes';
import { AppsPage } from './apps.page';

const many = (n: number): AppEntry[] => Array.from({ length: n }, (_, i) => ({ id: `id${String(i).padStart(3, '0')}`, name: `App ${String(i).padStart(3, '0')}` }));

describe('AppsPage', () => {
  let send: ReturnType<typeof vi.fn>;
  let list: AppEntry[];
  let state: ReturnType<typeof signal<string>>;

  beforeEach(() => {
    localStorage.clear();
    state = signal('online');
    vi.useFakeTimers();
    list = [{ id: 'z', name: 'Zoom' }, { id: 'c', name: 'calculator' }, { id: 'n', name: 'Notepad' }];
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'apps.list') return list;
      if (cmd === 'apps.icons') return Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, id === 'z' ? 'data:image/png;base64,AAA' : null]));
      return {};
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'apps', component: AppsPage }, { path: 'home', children: [] }]), { provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  afterEach(() => { document.body.replaceChildren(); document.documentElement.removeAttribute('style'); });

  /** Opens the page. `wait` lets the moment pass in which a leftover tap from the page before is ignored. */
  async function render(url = '/apps', wait = true) {
    const f = await RouterTestingHarness.create(url);
    const el = f.routeNativeElement as HTMLElement;
    document.body.appendChild(f.fixture.nativeElement);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    if (wait) await vi.advanceTimersByTimeAsync(600);
    return { f, el, session: TestBed.inject(Session) };
  }
  /** Program rows only: the built-in Discord rows that lead the list when adding have their own test. */
  const programs = (el: HTMLElement, what: string) => ([...el.querySelectorAll(what)] as HTMLElement[]).filter((b) => !b.getAttribute('aria-label')!.startsWith('Discord '));
  const tiles = (el: HTMLElement) => programs(el, '.app');
  const names = (el: HTMLElement) => tiles(el).map((t) => t.querySelector('.nm')!.textContent!.trim());
  const calls = (cmd: string) => send.mock.calls.filter((c) => c[0] === cmd);
  const ptr = (t: HTMLElement, type: string, detail = 0) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 1, clientY: 1, pointerId: 5, detail }));
  /** What a finger does: press, lift, and the click the browser makes of it. */
  const tap = (t: HTMLElement) => { ptr(t, 'pointerdown'); ptr(t, 'pointerup'); ptr(t, 'click', 1); };
  /** What Enter, Space or a screen reader does: a click with no finger. */
  const keyClick = (t: HTMLElement) => t.click();
  const field = (el: HTMLElement) => el.querySelector('input[aria-label="Search your apps"]') as HTMLInputElement;
  const type = (f: { detectChanges(): void }, el: HTMLElement, text: string) => { const i = field(el); i.value = text; i.dispatchEvent(new Event('input')); f.detectChanges(); };
  /** Enter in the field: the browser submits the form. */
  const enter = async (f: { detectChanges(): void }, el: HTMLElement) => {
    const e = new Event('submit', { bubbles: true, cancelable: true });
    el.querySelector('form')!.dispatchEvent(e);
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return e;
  };
  const pins = (el: HTMLElement) => programs(el, '.pin');
  const saved = () => (JSON.parse(localStorage.getItem('quick-actions-v1') ?? '[]') as { id: string }[]).map((a) => a.id);
  const settle = async (f: { detectChanges(): void }) => { await vi.advanceTimersByTimeAsync(0); f.detectChanges(); };

  it('loads the list with a 20 s timeout and shows it sorted; search filters it', async () => {
    const { f, el } = await render();
    expect(send).toHaveBeenCalledWith('apps.list', undefined, 20000);
    expect(names(el)).toEqual(['calculator', 'Notepad', 'Zoom']);
    type(f, el, 'NOTE');
    expect(names(el)).toEqual(['Notepad']);
  });

  it('shows a skeleton while the list loads', async () => {
    send.mockImplementation(() => new Promise(() => {}));
    const { el } = await render();
    expect(el.querySelector('app-skeleton')).toBeTruthy();
  });

  it('requests icons in batches of 24 for what is shown and never twice for the same id; an icon replaces the letter tile', async () => {
    list = many(60);
    const { f, el } = await render();
    const first = calls('apps.icons');
    expect(first.length).toBe(1);
    expect((first[0][1] as { appIds: string[] }).appIds.length).toBe(24);
    expect(first[0][2]).toBe(20000);
    type(f, el, 'app 00');
    await vi.advanceTimersByTimeAsync(0);
    const asked = calls('apps.icons').flatMap((c) => (c[1] as { appIds: string[] }).appIds);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it('keeps one apps.icons request in flight through a fling and retries a failed batch only twice', async () => {
    list = many(120);
    let inflight = 0, peak = 0;
    send.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'apps.list') return list;
      if (cmd !== 'apps.icons') return {};
      inflight++; peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 30));
      inflight--;
      return Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, null]));
    });
    const { f, el } = await render();
    const rows = el.querySelector('.rows-list')!;
    for (let y = 0; y <= 7000; y += 700) { rows.getBoundingClientRect = () => ({ top: 200 - y, height: 120 * 64 }) as DOMRect; window.dispatchEvent(new Event('scroll')); f.detectChanges(); await vi.advanceTimersByTimeAsync(5); }
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls('apps.icons').flatMap((c) => (c[1] as { appIds: string[] }).appIds)).toContain('id119'); // the ones on screen, not a queue from the top
    expect(peak).toBe(1);
    const asked = calls('apps.icons').flatMap((c) => (c[1] as { appIds: string[] }).appIds);
    expect(new Set(asked).size).toBe(asked.length);
    expect(calls('apps.icons').every((c) => (c[1] as { appIds: string[] }).appIds.length <= 24)).toBe(true);
  });

  it('a failing icon request is retried once more and then given up', async () => {
    send.mockImplementation(async (cmd: string) => { if (cmd === 'apps.list') return list; if (cmd === 'apps.icons') throw new Error('x'); return {}; });
    await render();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls('apps.icons').length).toBe(2);
  });

  it('icons arriving replace the letter tile', async () => {
    const { f, el } = await render();
    f.detectChanges();
    const zoom = tiles(el).find((t) => t.textContent!.includes('Zoom'))!;
    expect(zoom.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,AAA');
    expect(tiles(el)[0].querySelector('img')).toBeNull();
  });

  it('tapping opens the program and toasts; the agent\'s refusal shows as a red toast', async () => {
    const { f, el, session } = await render();
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledWith('apps.open', { appId: 'n' }, 20000);
    expect(session.notice()).toEqual({ text: 'Opening Notepad on your laptop', bad: false });
    send.mockImplementation(async (cmd: string) => { if (cmd === 'apps.open') throw new Error("That program isn't in the list. Refresh and try again."); return []; });
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(session.notice()).toEqual({ text: "That program isn't in the list. Refresh and try again.", bad: true });
  });

  it('+ adds to Quick actions and turns into a tick, a second tap takes it out again; nothing opens', async () => {
    const { f, el } = await render();
    const pin = pins(el)[2];
    expect(pin.getAttribute('aria-label')).toBe('Zoom in Quick actions');
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    tap(pin); await settle(f);
    expect(saved()).toEqual(['z']);
    expect(pins(el)[2].getAttribute('aria-pressed')).toBe('true');
    expect(pins(el)[1].getAttribute('aria-pressed')).toBe('false');
    expect(TestBed.inject(QuickActions).icons()['z']).toBe('data:image/png;base64,AAA'); // Home shows it at once
    keyClick(pins(el)[2]); await settle(f);
    expect(saved()).toEqual([]);
    expect(pins(el)[2].getAttribute('aria-pressed')).toBe('false');
    expect(calls('apps.open').length).toBe(0);
  });

  it('a full Quick actions says so', async () => {
    localStorage.setItem('quick-actions-v1', JSON.stringify(many(8)));
    const { f, el, session } = await render();
    tap(pins(el)[0]); await settle(f);
    expect(session.notice()).toEqual({ text: 'Quick actions holds 8. Remove one first.', bad: true });
    expect(saved().length).toBe(8);
    expect(pins(el)[0].getAttribute('aria-pressed')).toBe('false');
  });

  describe('adding to Quick actions (/apps?add=1)', () => {
    it('says what it is for, and a tap, Enter or a screen-reader click on a row adds and never opens', async () => {
      const { f, el } = await render('/apps?add=1');
      expect(el.querySelector('h1')!.textContent!.trim()).toBe('Add to Quick actions');
      expect(el.querySelector('app-page-head')).toBeNull();
      tap(tiles(el)[0]); await settle(f);
      keyClick(tiles(el)[1]); await settle(f);
      expect(saved()).toEqual(['c', 'n']);
      expect(tiles(el).map((t) => t.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false']);
      expect(el.textContent).toContain('2 of 8 chosen');
      tap(tiles(el)[0]); await settle(f);
      expect(saved()).toEqual(['n']);
      expect(calls('apps.open').length).toBe(0);
    });

    it('Enter in the field adds the first result; again, it says it is there and does not take it out', async () => {
      const { f, el, session } = await render('/apps?add=1');
      type(f, el, 'zo');
      await enter(f, el);
      expect(saved()).toEqual(['z']);
      await enter(f, el);
      expect(saved()).toEqual(['z']);
      expect(session.notice()).toEqual({ text: 'Zoom is already in Quick actions.', bad: false });
      expect(calls('apps.open').length).toBe(0);
    });

    it('a full Quick actions refuses a row tap and Enter too', async () => {
      localStorage.setItem('quick-actions-v1', JSON.stringify(many(8)));
      const { f, el, session } = await render('/apps?add=1');
      tap(tiles(el)[0]); await settle(f);
      expect(session.notice()).toEqual({ text: 'Quick actions holds 8. Remove one first.', bad: true });
      session.say('');
      type(f, el, 'zo'); await enter(f, el);
      expect(session.notice()).toEqual({ text: 'Quick actions holds 8. Remove one first.', bad: true });
      expect(saved().length).toBe(8);
      expect(calls('apps.open').length).toBe(0);
    });

    it('Done goes Home, and the next normal visit opens programs again', async () => {
      const { f, el } = await render('/apps?add=1');
      ([...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Done') as HTMLButtonElement).click();
      await settle(f);
      expect(TestBed.inject(Router).url).toBe('/home');
      const page = await f.navigateByUrl('/apps', AppsPage).then(() => f.routeNativeElement as HTMLElement);
      await settle(f);
      await vi.advanceTimersByTimeAsync(600);
      expect(page.querySelector('app-page-head')).toBeTruthy();
      tap(tiles(page)[0]); await settle(f);
      expect(calls('apps.open').length).toBe(1);
      expect(saved()).toEqual([]);
    });

    it('is only the address: going to /apps without leaving the page ends it, and only add=1 starts it', async () => {
      const { f, el } = await render('/apps?add=1');
      await TestBed.inject(Router).navigateByUrl('/apps'); await settle(f);
      await vi.advanceTimersByTimeAsync(600);
      expect(el.querySelector('app-page-head')).toBeTruthy();
      tap(tiles(el)[0]); await settle(f);
      expect(calls('apps.open').length).toBe(1);
      await TestBed.inject(Router).navigateByUrl('/apps?add=0'); await settle(f);
      expect(el.querySelector('app-page-head')).toBeTruthy();
    });
  });

  describe('search field', () => {
    it('Enter opens the first result; with nothing typed or nothing found it does nothing', async () => {
      const { f, el } = await render();
      expect((await enter(f, el)).defaultPrevented).toBe(true); // or the page would reload
      type(f, el, 'qqqq'); await enter(f, el);
      expect(calls('apps.open').length).toBe(0);
      expect(el.querySelector('[role="status"]')!.textContent).toContain('No app called “qqqq”');
      type(f, el, 'o'); await enter(f, el);
      expect(calls('apps.open')).toEqual([['apps.open', { appId: 'c' }, 20000]]); // calculator, Notepad, Zoom: all contain it
    });

    it('has a search icon, and a clear button only while there is text; clearing empties it and keeps the keyboard', async () => {
      const { f, el } = await render();
      expect(el.querySelector('.field svg')).toBeTruthy();
      expect(el.querySelector('.clear')).toBeNull();
      type(f, el, 'zoom');
      const clear = el.querySelector('.clear') as HTMLButtonElement;
      expect(clear.getAttribute('aria-label')).toBe('Clear search');
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      clear.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true); // the field never loses focus, so the keyboard stays
      clear.click(); f.detectChanges();
      expect(field(el).value).toBe('');
      expect(document.activeElement).toBe(field(el));
      expect(names(el).length).toBe(3);
      expect(el.querySelector('.clear')).toBeNull();
    });

    it('marks the matched letters and never reads a name as HTML', async () => {
      list = [{ id: 'x', name: '<img src=x onerror=alert(1)> Word' }, { id: 'v', name: 'Visual Studio Code' }];
      const { f, el } = await render();
      type(f, el, 'vsc');
      expect([...el.querySelectorAll('.nm u')].map((u) => u.textContent)).toEqual(['V', 'S', 'C']);
      expect(names(el)).toEqual(['Visual Studio Code']);
      type(f, el, 'word');
      expect(el.querySelector('.nm img')).toBeNull();
      expect(names(el)).toEqual(['<img src=x onerror=alert(1)> Word']);
      expect(el.querySelector('.nm u')!.textContent).toBe('Word');
    });

    it('keeps dark text on white in every theme and over a photo', async () => {
      const { el } = await render();
      const hex = (c: string) => '#' + c.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
      const all: (() => void)[] = [...(Object.keys(THEMES) as ThemeId[]).map((t) => () => applyTheme(t)), () => applyPhotoTheme({ mint: '#ffffff', sky: '#ffffff' }, 'sand')];
      for (const apply of all) {
        apply();
        const c = getComputedStyle(field(el));
        expect(hex(c.backgroundColor)).toBe('#ffffff');
        expect(contrast(hex(c.color), '#ffffff')).toBeGreaterThan(12);
        expect(hex(c.caretColor)).toBe(hex(c.color));
        expect(c.fontSize).toBe('18px');
      }
    });
  });

  it('Refresh asks for a new scan', async () => {
    const { f, el } = await render();
    (el.querySelector('.refresh') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(send).toHaveBeenCalledWith('apps.list', { refresh: true }, 20000);
  });

  it('a failed load says so kindly and offers Refresh', async () => {
    send.mockImplementation(async () => { throw new Error('timeout'); });
    const { el } = await render();
    expect(el.textContent).toContain("Couldn't read the program list");
  });

  it('opened before the laptop answers, it waits and then fills in by itself; a reconnect does not read a list it already has', async () => {
    state.set('connecting');
    const { f, el } = await render();
    expect(calls('apps.list').length).toBe(0);
    expect(el.querySelector('app-skeleton')).toBeNull(); // nothing is being read
    expect(el.querySelector('[role="status"]')!.textContent).toContain("Your laptop isn't connected.");
    const refresh = el.querySelector('.refresh') as HTMLButtonElement;
    expect(refresh.textContent!.trim()).toBe('Refresh');
    expect(refresh.disabled).toBe(false);
    state.set('online'); await settle(f); await settle(f);
    expect(names(el).length).toBe(3);
    state.set('reconnecting'); await settle(f);
    state.set('online'); await settle(f);
    expect(calls('apps.list').length).toBe(1);
  });

  for (const url of ['/apps?add=1', '/apps']) {
    it(`a leftover tap from Home is ignored for a moment after arriving at ${url}`, async () => {
      const { f, el } = await render(url, false);
      await vi.advanceTimersByTimeAsync(300);
      tap(tiles(el)[0]); tap(pins(el)[1]); await settle(f);
      expect(saved()).toEqual([]);
      expect(calls('apps.open').length).toBe(0);
      await vi.advanceTimersByTimeAsync(300);
      tap(pins(el)[0]); await settle(f);
      expect(saved()).toEqual(['c']);
    });
  }

  it('entering add mode without leaving the page counts as arriving too, and Enter on a row works at once', async () => {
    const { f, el } = await render();
    await TestBed.inject(Router).navigateByUrl('/apps?add=1'); await settle(f);
    tap(tiles(el)[0]); await settle(f);
    expect(saved()).toEqual([]);
    keyClick(tiles(el)[0]); await settle(f);
    expect(saved()).toEqual(['c']);
  });

  it('typing, clearing and Enter bring a list scrolled down back to its start; a page near the top is left alone', async () => {
    const { f, el } = await render();
    let y = 9000;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(((o: ScrollToOptions) => { y = o.top!; }) as typeof window.scrollTo);
    (el.querySelector('.start') as HTMLElement).getBoundingClientRect = () => ({ top: 120 - y }) as DOMRect;
    type(f, el, 'zo'); expect(y).toBe(120);
    y = 9000; (el.querySelector('.clear') as HTMLElement).click(); f.detectChanges(); expect(y).toBe(120);
    type(f, el, 'zo'); y = 9000; await enter(f, el); expect(y).toBe(120);
    scrollTo.mockClear(); y = 40;
    type(f, el, 'z');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('a tap on a row keeps the keyboard while adding but not while opening; + and the tick always keep it', async () => {
    const kept = (t: HTMLElement) => { const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; };
    const { f, el } = await render('/apps?add=1');
    expect(kept(tiles(el)[0])).toBe(true);
    expect(kept(pins(el)[0])).toBe(true);
    await TestBed.inject(Router).navigateByUrl('/apps'); await settle(f);
    expect(kept(tiles(el)[0])).toBe(false);
    expect(kept(pins(el)[0])).toBe(true);
  });

  it('a row stays the same element while the list around it changes, so focus and its icon stay', async () => {
    const { f, el } = await render();
    const zoom = tiles(el)[2];
    zoom.focus();
    type(f, el, 'zo');
    expect(tiles(el)[0]).toBe(zoom);
    tap(pins(el)[0]); await settle(f);
    expect(tiles(el)[0]).toBe(zoom);
    expect(document.activeElement).toBe(zoom);
  });

  it('Done stays in the sticky bar with the field, and replaces the address so Back does not return to adding', async () => {
    const { f, el } = await render('/apps?add=1');
    const done = el.querySelector('.bar .done') as HTMLButtonElement;
    expect(done).toBeTruthy();
    expect(done.type).toBe('button'); // it must not submit the search
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    done.click(); await settle(f);
    expect(go).toHaveBeenCalledWith('/home', { replaceUrl: true });
  });

  it('a touch right after a scroll (stopping a fling) or one that moved the list does not open a program', async () => {
    const { el } = await render();
    let y = 0;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    window.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(50);
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(1);
    ptr(tiles(el)[1], 'pointerdown');
    y = 40; window.dispatchEvent(new Event('scroll'));
    ptr(tiles(el)[1], 'pointerup'); ptr(tiles(el)[1], 'click', 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(1);
  });

  it('a keyboard click on a row far down the page is not swallowed when no finger has touched the list', async () => {
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => 3760);
    const { el } = await render();
    tiles(el)[1].dispatchEvent(new PointerEvent('click', { bubbles: true, pointerId: -1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open')).toHaveLength(1);
  });

  it('a stopped fling does not swallow a later screen-reader click', async () => {
    const { el } = await render();
    window.dispatchEvent(new Event('scroll'));
    ptr(tiles(el)[1], 'pointerdown');
    keyClick(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(1);
  });

  it('adding offers the Discord buttons first, and never asks the laptop for their icons', async () => {
    const { f, el } = await render('/apps?add=1');
    const rows = [...el.querySelectorAll('.app')] as HTMLElement[];
    expect(rows.slice(0, 2).map((r) => r.getAttribute('aria-label'))).toEqual(['Discord mute', 'Discord deafen']);
    tap(rows[0]); await settle(f);
    expect(saved()).toEqual(['discord:mute']);
    expect(calls('apps.icons').flatMap((c) => (c[1] as { appIds: string[] }).appIds).filter((id) => id.startsWith('discord:'))).toEqual([]);
  });

  it('the plain Apps page has no Discord buttons', async () => {
    const { el } = await render();
    expect([...el.querySelectorAll('.app[aria-label^="Discord "]')]).toEqual([]);
  });
});
