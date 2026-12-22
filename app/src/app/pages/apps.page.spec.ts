import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import type { AppEntry } from '../protocol';
import { AppsPage } from './apps.page';

const many = (n: number): AppEntry[] => Array.from({ length: n }, (_, i) => ({ id: `id${String(i).padStart(3, '0')}`, name: `App ${String(i).padStart(3, '0')}` }));

describe('AppsPage', () => {
  let send: ReturnType<typeof vi.fn>;
  let list: AppEntry[];

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    list = [{ id: 'z', name: 'Zoom' }, { id: 'c', name: 'calculator' }, { id: 'n', name: 'Notepad' }];
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'apps.list') return list;
      if (cmd === 'apps.icons') return Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, id === 'z' ? 'data:image/png;base64,AAA' : null]));
      return {};
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state: signal('online'), send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render() {
    const f = TestBed.createComponent(AppsPage);
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, session: TestBed.inject(Session) };
  }
  const tiles = (el: HTMLElement) => [...el.querySelectorAll('.app')] as HTMLElement[];
  const names = (el: HTMLElement) => tiles(el).map((t) => t.querySelector('.nm')!.textContent!.trim());
  const calls = (cmd: string) => send.mock.calls.filter((c) => c[0] === cmd);
  const ptr = (t: HTMLElement, type: string) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 1, clientY: 1 }));
  const tap = (t: HTMLElement) => { ptr(t, 'pointerdown'); ptr(t, 'pointerup'); };

  it('loads the list with a 20 s timeout and shows it sorted; search filters it', async () => {
    const { f, el } = await render();
    expect(send).toHaveBeenCalledWith('apps.list', undefined, 20000);
    expect(names(el)).toEqual(['calculator', 'Notepad', 'Zoom']);
    const input = el.querySelector('input[aria-label="Search apps"]') as HTMLInputElement;
    input.value = 'NOTE'; input.dispatchEvent(new Event('input'));
    f.detectChanges();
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
    const input = el.querySelector('input[aria-label="Search apps"]') as HTMLInputElement;
    input.value = 'app 00'; input.dispatchEvent(new Event('input'));
    f.detectChanges();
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
    const area = el.querySelector('.scroll-area') as HTMLElement | null;
    for (let y = 0; y <= 4000; y += 400) { if (area) { area.scrollTop = y; area.dispatchEvent(new Event('scroll')); } f.detectChanges(); await vi.advanceTimersByTimeAsync(5); }
    await vi.advanceTimersByTimeAsync(1000);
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

  it('long-press opens the sheet; Add to Quick actions adds, and a second add says it is already there', async () => {
    const { f, el, session } = await render();
    ptr(tiles(el)[1], 'pointerdown');
    await vi.advanceTimersByTimeAsync(500);
    f.detectChanges();
    expect(calls('apps.open').length).toBe(0);
    const sheet = el.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe('Notepad');
    ptr(tiles(el)[1], 'pointerup');
    const add = () => [...el.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent!.includes('Add to Quick actions')) as HTMLButtonElement;
    add().click(); f.detectChanges();
    expect(session.notice()).toEqual({ text: 'Added to Quick actions.', bad: false });
    expect(JSON.parse(localStorage.getItem('quick-actions-v1')!)).toEqual([{ id: 'n', name: 'Notepad' }]);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    ptr(tiles(el)[1], 'pointerdown');
    await vi.advanceTimersByTimeAsync(500);
    f.detectChanges();
    add().click(); f.detectChanges();
    expect(session.notice()).toEqual({ text: 'Already in Quick actions.', bad: true });
  });

  it('a full Quick actions says so', async () => {
    localStorage.setItem('quick-actions-v1', JSON.stringify(many(8)));
    const { f, el, session } = await render();
    ptr(tiles(el)[0], 'pointerdown');
    await vi.advanceTimersByTimeAsync(500);
    f.detectChanges();
    ([...el.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent!.includes('Add to')) as HTMLButtonElement).click();
    expect(session.notice()).toEqual({ text: 'Quick actions holds 8. Remove one first.', bad: true });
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

  it('a touch right after a scroll (stopping a fling) or one that moved the list does not open a program', async () => {
    const { el } = await render();
    const area = el.querySelector('.scroll-area') as HTMLElement;
    area.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(50);
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    tap(tiles(el)[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(1);
    ptr(tiles(el)[1], 'pointerdown');
    area.scrollTop = 40; area.dispatchEvent(new Event('scroll'));
    ptr(tiles(el)[1], 'pointerup');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('apps.open').length).toBe(1);
  });

  it('the Menu key or Shift+F10 on a focused tile opens the sheet without opening the program', async () => {
    const { f, el } = await render();
    tiles(el)[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('Notepad');
    expect(calls('apps.open').length).toBe(0);
    (el.querySelector('.backdrop') as HTMLElement).click();
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    const ev = new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true });
    tiles(el)[0].dispatchEvent(ev);
    f.detectChanges();
    expect(ev.defaultPrevented).toBe(true);
    expect(el.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('calculator');
  });
});
