import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HOME_GRID, SECTIONS } from '../sections';
import { Session } from '../session';
import type { ClipItem, Stats } from '../protocol';
import { QuickActions } from '../quick-actions';
import { HomePage } from './home.page';

const stats = (over: Partial<Stats> = {}): Stats => ({
  ts: 1, cpu: { load: 34, temp: 55, power: null }, ram: { used: 1, total: 2 },
  gpu: { name: 'x', load: 52, temp: 61, vramUsed: 1, vramTotal: 2, fan: null, power: null },
  disk: null, net: { rx: 0, tx: 0 }, battery: null, procs: [], ...over,
});

describe('HomePage', () => {
  const st = signal<Stats | null>(null);
  const clips = signal<ClipItem[]>([]);
  const state = signal('online');
  let send: ReturnType<typeof vi.fn>;
  let session: { conn: unknown; say: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    localStorage.clear();
    st.set(null);
    clips.set([]);
    state.set('online');
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) =>
      cmd === 'apps.icons' ? Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, id === 'a' ? 'data:image/png;base64,AAA' : null])) : {});
    session = { conn: { stats: st, clips, state, send }, say: vi.fn() };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Session, useValue: session }],
    });
  });

  function render() {
    const f = TestBed.createComponent(HomePage);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }

  it('shows one card per section in grid order', () => {
    const { el } = render();
    const labels = [...el.querySelectorAll('.grid .tile .lbl')].map((x) => x.textContent!.trim());
    expect(labels).toEqual(HOME_GRID.map((id) => SECTIONS[id].label));
  });

  it('shows a skeleton until stats arrive, then the numbers', () => {
    const { f, el } = render();
    expect(el.querySelector('app-skeleton')).toBeTruthy();
    st.set(stats());
    f.detectChanges();
    expect(el.querySelector('app-skeleton')).toBeNull();
    const text = el.querySelector('.stats')!.textContent!;
    expect(text).toContain('34%');
    expect(text).toContain('52%');
    expect(text).toContain('55°');
  });

  it('uses the GPU temperature, labelled, when the CPU has none', () => {
    st.set(stats({ cpu: { load: 10, temp: null, power: null } }));
    const { el } = render();
    const text = el.querySelector('.stats')!.textContent!;
    expect(text).toContain('61°');
    expect(text).toContain('GPU temp');
  });

  it('shows — for GPU when there is none', () => {
    st.set(stats({ gpu: null }));
    const { el } = render();
    const cols = el.querySelectorAll('.stats .col');
    expect(cols[1].textContent).toContain('—');
  });

  it('shows the clipboard badge only when there is something new', () => {
    localStorage.setItem('clip-seen-at-v1', '1000');
    const { f, el } = render();
    expect(el.querySelector('.badge')).toBeNull();
    clips.set([{ id: 1, at: 2000, from: 'laptop', kind: 'text', text: 'a' }, { id: 2, at: 1500, from: 'phone', kind: 'text', text: 'b' }]);
    f.detectChanges();
    expect(el.querySelector('.badge')!.textContent!.trim()).toBe('1');
    localStorage.setItem('clip-seen-at-v1', '2000');
    const g = render();
    expect(g.el.querySelector('.badge')).toBeNull();
  });

  it('shows no badge on first run and writes a baseline', () => {
    clips.set([{ id: 1, at: 1000, from: 'laptop', kind: 'text', text: 'a' }]);
    const { el } = render();
    expect(el.querySelector('.badge')).toBeNull();
    expect(localStorage.getItem('clip-seen-at-v1')).toBe('1000');
  });

  it('badges a clip newer than the baseline', () => {
    localStorage.setItem('clip-seen-at-v1', '1000');
    clips.set([{ id: 1, at: 1001, from: 'laptop', kind: 'text', text: 'a' }]);
    const { el } = render();
    expect(el.querySelector('.badge')!.textContent!.trim()).toBe('1');
  });

  it('labels the strip with its values', () => {
    st.set(stats());
    const { el } = render();
    expect(el.querySelector('.stats')!.getAttribute('aria-label')).toBe('Stats: CPU 34%, GPU 52%, temperature 55°');
  });

  const save = (n: number) => localStorage.setItem('quick-actions-v1', JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: String.fromCharCode(97 + i), name: `App ${String.fromCharCode(97 + i)}` }))));
  const tiles = (el: HTMLElement) => [...el.querySelectorAll('.qa[data-index]')] as HTMLElement[];
  const settle = async (f: { detectChanges(): void; whenStable(): Promise<unknown> }) => { await Promise.resolve(); await Promise.resolve(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
  const calls = (cmd: string) => send.mock.calls.filter((c) => c[0] === cmd);
  const click = (e: Element) => (e as HTMLElement).click();

  it('shows the saved programs, a + tile that goes to Apps in add mode, and no "coming soon" placeholder', () => {
    save(2);
    const { el } = render();
    expect(tiles(el).map((t) => t.querySelector('.nm')!.textContent!.trim())).toEqual(['App a', 'App b']);
    expect(el.querySelector('.addtile')!.getAttribute('href')).toBe('/apps?add=1');
    expect(el.textContent).not.toContain('coming soon');
  });

  it('an empty list shows "Add your favourite programs" and the + tile', () => {
    const { el } = render();
    expect(el.querySelector('.qas')!.textContent).toContain('Add your favourite programs');
    expect(el.querySelector('.addtile')!.getAttribute('href')).toBe('/apps?add=1');
    expect(calls('apps.open').length).toBe(0);
    expect(el.querySelector('.edit')).toBeNull();
  });

  it('tapping a program sends apps.open with its appId', async () => {
    save(2);
    const { f, el } = render();
    click(tiles(el)[1].querySelector('.go')!);
    await settle(f);
    expect(send).toHaveBeenCalledWith('apps.open', { appId: 'b' }, 20000);
    expect(session.say).toHaveBeenCalledWith('Opening App b on your laptop');
  });

  it('Edit shows ✕ on each tile, removing works, tapping does not open while editing, and Done leaves edit mode', async () => {
    save(3);
    const { f, el } = render();
    expect(el.querySelector('.rm')).toBeNull();
    click(el.querySelector('.edit')!);
    f.detectChanges();
    expect(el.querySelector('.edit')!.textContent!.trim()).toBe('Done');
    expect(el.querySelectorAll('.rm').length).toBe(3);
    click(tiles(el)[0].querySelector('.go')!);
    await settle(f);
    expect(calls('apps.open').length).toBe(0);
    click(tiles(el)[1].querySelector('.rm')!);
    f.detectChanges();
    expect(tiles(el).length).toBe(2);
    expect(TestBed.inject(QuickActions).items().map((a) => a.id)).toEqual(['a', 'c']);
    click(el.querySelector('.edit')!);
    f.detectChanges();
    expect(el.querySelector('.rm')).toBeNull();
    expect(el.querySelector('.edit')!.textContent!.trim()).toBe('Edit');
  });

  it('dragging a tile onto another reorders the saved list', () => {
    save(3);
    const { f, el } = render();
    click(el.querySelector('.edit')!);
    f.detectChanges();
    tiles(el).forEach((t, i) => (t.getBoundingClientRect = () => ({ left: i * 100, top: 0, right: i * 100 + 90, bottom: 90 }) as DOMRect));
    const ev = (t: Element, type: string, x: number, init: PointerEventInit = {}) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 10, isPrimary: true, pointerId: 1, ...init }));
    ev(tiles(el)[0].querySelector('.go')!, 'pointerdown', 10);
    ev(tiles(el)[2], 'pointerup', 210);
    f.detectChanges();
    expect(TestBed.inject(QuickActions).items().map((a) => a.id)).toEqual(['b', 'c', 'a']);
  });

  it('asks for missing icons once, in batches of 24, and shows them', async () => {
    save(3);
    TestBed.inject(QuickActions).setIcons({ c: null });
    const { f, el } = render();
    await settle(f);
    expect(calls('apps.icons')).toEqual([['apps.icons', { appIds: ['a', 'b'] }, 20000]]);
    expect(el.querySelector('.qa[data-index="0"] img')!.getAttribute('src')).toBe('data:image/png;base64,AAA');
    f.detectChanges();
    await settle(f);
    expect(calls('apps.icons').length).toBe(1);
  });

  it('removing the last program leaves edit mode, so the next added one does not wiggle', async () => {
    save(1);
    const { f, el } = render();
    click(el.querySelector('.edit')!);
    f.detectChanges();
    expect(el.querySelector('.qas')!.classList.contains('editing')).toBe(true);
    click(tiles(el)[0].querySelector('.rm')!);
    f.detectChanges(); await settle(f);
    expect(el.querySelector('.qas')!.classList.contains('editing')).toBe(false);
    TestBed.inject(QuickActions).add({ id: 'z', name: 'Zed' });
    f.detectChanges();
    expect(el.querySelector('.qas')!.classList.contains('editing')).toBe(false);
  });

  it('a failed icon request stores nothing (no "not scanned yet" nulls), is retried, and then fills in', async () => {
    vi.useFakeTimers();
    try {
      save(2);
      let fail = true;
      send.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd !== 'apps.icons') return {};
        if (fail) throw new Error('The laptop took too long to respond.');
        return Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, id === 'a' ? 'data:image/png;base64,AAA' : null]));
      });
      const { f } = render();
      await vi.advanceTimersByTimeAsync(0);
      expect(localStorage.getItem('quick-icons-v1')).toBeNull();
      expect(TestBed.inject(QuickActions).icons()).toEqual({});
      fail = false;
      await vi.advanceTimersByTimeAsync(2100);
      f.detectChanges();
      expect(TestBed.inject(QuickActions).icons()).toEqual({ a: 'data:image/png;base64,AAA', b: null });
    } finally { vi.useRealTimers(); }
  });

  it('never has two icon requests in flight', async () => {
    vi.useFakeTimers();
    try {
      save(3);
      let inflight = 0, peak = 0;
      send.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd !== 'apps.icons') return {};
        inflight++; peak = Math.max(peak, inflight);
        await new Promise((r) => setTimeout(r, 50));
        inflight--;
        return Object.fromEntries((args!['appIds'] as string[]).map((id) => [id, null]));
      });
      const { f } = render();
      TestBed.inject(QuickActions).add({ id: 'q', name: 'Q' });
      f.detectChanges();
      await vi.advanceTimersByTimeAsync(500);
      expect(peak).toBe(1);
      expect(TestBed.inject(QuickActions).icons()['q']).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('does not render a stored icon that is not an image data URL', () => {
    save(1);
    TestBed.inject(QuickActions).setIcons({ a: 'javascript:alert(1)' });
    const { el } = render();
    expect(el.querySelector('.qa[data-index="0"] img')).toBeNull();
  });

  it('a "not in the list" failure toasts "That program isn\'t on this laptop any more." and enters edit mode', async () => {
    save(1);
    const { f, el } = render();
    send.mockImplementation(async (cmd: string) => { if (cmd === 'apps.open') throw new Error("That program isn't in the list. Refresh and try again."); return {}; });
    click(tiles(el)[0].querySelector('.go')!);
    await settle(f);
    expect(session.say).toHaveBeenCalledWith("That program isn't on this laptop any more.", true);
    expect(el.querySelectorAll('.rm').length).toBe(1);
  });

  it('any other failure shows the agent\'s message as it is', async () => {
    save(1);
    const { f, el } = render();
    send.mockImplementation(async (cmd: string) => { if (cmd === 'apps.open') throw new Error('Nope.'); return {}; });
    click(tiles(el)[0].querySelector('.go')!);
    await settle(f);
    expect(session.say).toHaveBeenCalledWith('Nope.', true);
    expect(el.querySelector('.rm')).toBeNull();
  });

  it('with eight saved programs the + tile is not shown', () => {
    save(8);
    const { el } = render();
    expect(tiles(el).length).toBe(8);
    expect(el.querySelector('.addtile')).toBeNull();
  });

  it('the letter tile does not carry the Everything grid\'s tile class', () => {
    save(1);
    const { el } = render();
    const l = el.querySelector('.qa[data-index="0"] [aria-hidden="true"]')!;
    expect(l.classList.contains('tile')).toBe(false);
    expect(l.classList.contains('letter')).toBe(true);
  });

  it('the empty + tile spans the whole row and has no label that differs from its text', () => {
    const { el } = render();
    const a = el.querySelector('.addtile')!;
    expect(a.classList.contains('empty')).toBe(true);
    expect(a.hasAttribute('aria-label')).toBe(false);
  });

  it('the dragged tile follows the pointer and the drop target is highlighted; nothing reorders until release', () => {
    save(3);
    const { f, el } = render();
    click(el.querySelector('.edit')!);
    f.detectChanges();
    tiles(el).forEach((t, i) => (t.getBoundingClientRect = () => ({ left: i * 100, top: 0, right: i * 100 + 90, bottom: 90 }) as DOMRect));
    const ev = (t: Element, type: string, x: number, init: PointerEventInit = {}) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 10, isPrimary: true, pointerId: 1, ...init }));
    ev(tiles(el)[0].querySelector('.go')!, 'pointerdown', 10);
    ev(tiles(el)[0], 'pointermove', 110);
    f.detectChanges();
    expect(tiles(el)[0].style.transform).toContain('translate(100px');
    expect(tiles(el)[1].classList.contains('target')).toBe(true);
    expect(TestBed.inject(QuickActions).items().map((a) => a.id)).toEqual(['a', 'b', 'c']);
  });

  it('a cancelled drag leaves no stale state, so a later tap cannot reorder; non-primary pointers are ignored', () => {
    save(3);
    const { f, el } = render();
    click(el.querySelector('.edit')!);
    f.detectChanges();
    tiles(el).forEach((t, i) => (t.getBoundingClientRect = () => ({ left: i * 100, top: 0, right: i * 100 + 90, bottom: 90 }) as DOMRect));
    const ev = (t: Element, type: string, x: number, init: PointerEventInit = {}) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 10, isPrimary: true, pointerId: 1, ...init }));
    ev(tiles(el)[0].querySelector('.go')!, 'pointerdown', 10, { isPrimary: false });
    ev(tiles(el)[2], 'pointerup', 210);
    expect(TestBed.inject(QuickActions).items().map((a) => a.id)).toEqual(['a', 'b', 'c']);
    ev(tiles(el)[0].querySelector('.go')!, 'pointerdown', 10);
    ev(tiles(el)[0], 'pointercancel', 10);
    ev(tiles(el)[2], 'pointerup', 210);
    f.detectChanges();
    expect(TestBed.inject(QuickActions).items().map((a) => a.id)).toEqual(['a', 'b', 'c']);
  });

  it('in edit mode the ✕ box stays inside the grid sideways and inside reserved space above, never reaching Edit/Done or other tiles', () => {
    save(2);
    const { f, el } = render();
    document.body.appendChild(el);
    click(el.querySelector('.edit')!);
    f.detectChanges();
    const rm = getComputedStyle(el.querySelector('.rm')!);
    const qas = getComputedStyle(el.querySelector('.qas')!);
    expect(parseFloat(rm.right)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(rm.top)).toBeGreaterThanOrEqual(-parseFloat(qas.paddingTop));
    expect(parseFloat(rm.top)).toBeGreaterThanOrEqual(-parseFloat(qas.rowGap));
    el.remove();
  });
});
