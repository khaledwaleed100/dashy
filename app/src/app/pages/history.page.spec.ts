import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION } from '../session';
import type { Point } from '../history-util';
import { HistoryPage } from './history.page';

const MIN = 60_000, T = new Date(2026, 11, 23, 12, 0).getTime();
const pt = (min: number, cpu: number, top: string | null = null, temp: number | null = 55, battery: number | null = 80): Point =>
  [T + min * MIN, cpu, temp, 20, 50, 40, battery, top];

describe('HistoryPage', () => {
  const state = signal<string>('online');
  const features = signal<string[] | null>(['history']);
  let send: ReturnType<typeof vi.fn>;
  let reply: unknown;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(T);
    state.set('online');
    features.set(['history']);
    reply = { step: MIN, points: [pt(-30, 20), pt(-29, 90, 'chrome'), pt(-1, 30)] };
    send = vi.fn(async () => reply);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, send, features, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  async function render() {
    const f = TestBed.createComponent(HistoryPage);
    const settle = async (ms = 0) => { f.detectChanges(); await vi.advanceTimersByTimeAsync(ms); f.detectChanges(); };
    await settle();
    const el = f.nativeElement as HTMLElement;
    const range = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent!.trim() === label)!;
    return { f, el, settle, range, text: () => el.textContent!.replace(/\s+/g, ' ') };
  }
  const asked = () => send.mock.calls.map((c) => (c[1] as { hours: number }).hours);

  it('asks for 24 hours, links to Stats and draws one chart each for load, temperature and memory', async () => {
    const { el, text } = await render();
    expect(send).toHaveBeenCalledWith('history.get', { hours: 24 });
    expect(el.querySelector('a[href="/stats"]')).not.toBeNull();
    expect(el.querySelectorAll('app-history-chart .plot svg')).toHaveLength(3);
    for (const name of ['Processor', 'Graphics', 'Memory', 'Battery']) expect(text()).toContain(name);
    // a gap splits the line into two parts
    expect(el.querySelector('app-history-chart .plot path.line')!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
  });

  it('lists busiest moments and gives screen readers a summary', async () => {
    const { el, text } = await render();
    expect(el.querySelectorAll('.busy li')).toHaveLength(1);
    expect(text()).toContain('chrome');
    expect(el.querySelector('app-history-chart .sr')!.textContent).toContain('Processor: 20% to 90%');
  });

  it('range buttons ask again and a late reply for the old range is dropped', async () => {
    let slow!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    const { el, settle, range, text } = await render();
    range('1 h').click();
    await settle();
    expect(asked()).toEqual([24, 1]);
    expect(range('1 h').getAttribute('aria-checked')).toBe('true');
    slow({ step: MIN, points: [pt(-5, 99, 'late.exe')] });
    await settle();
    expect(text()).not.toContain('late.exe');
    expect(el.querySelectorAll('.busy li')).toHaveLength(1);
  });

  it('refreshes each minute while visible, and reloads when online again', async () => {
    const { settle } = await render();
    await settle(60_000);
    expect(send).toHaveBeenCalledTimes(2);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await settle(120_000);
    expect(send).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(send).toHaveBeenCalledTimes(3);
    state.set('reconnecting');
    await settle(120_000);
    expect(send).toHaveBeenCalledTimes(3);
    state.set('online');
    await settle();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('touching a chart shows that time, the values and the program', async () => {
    const { el, settle } = await render();
    const area = el.querySelector<HTMLElement>('app-history-chart .plot')!;
    area.getBoundingClientRect = () => ({ left: 0, width: 240 }) as DOMRect;
    // the axis is the last 24 h up to the newest point: the 90% minute sits just before the end
    const x = 240 * (1 - 28 / (24 * 60));
    area.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, bubbles: true }));
    await settle();
    const read = el.querySelector('app-history-chart .read')!.textContent!;
    expect(read).toContain('90%');
    expect(read).toContain('chrome');
    expect(read).toMatch(/11:31/);
    expect(getComputedStyle(area).touchAction === 'pan-y' || area.style.touchAction === 'pan-y').toBe(true);
  });

  it('says so when there is nothing yet', async () => {
    reply = { step: MIN, points: [] };
    const { el, text } = await render();
    expect(text()).toContain('History starts when Rabtix starts on your laptop');
    expect(el.querySelector('app-history-chart')).toBeNull();
  });

  it('asks an old laptop to update, without sending', async () => {
    features.set([]);
    const { text } = await render();
    expect(text()).toContain('Update Rabtix on your laptop to see history');
    expect(send).not.toHaveBeenCalled();
  });

  it('says the laptop cannot be reached, and shows errors and nonsense plainly', async () => {
    state.set('reconnecting');
    const a = await render();
    expect(a.text()).toContain("Can't reach your laptop");
    send.mockImplementationOnce(async () => { throw new Error('History is not available on this laptop.'); });
    state.set('online');
    await a.settle();
    expect(a.text()).toContain('History is not available on this laptop.');
    reply = { nonsense: true };
    await a.settle(60_000);
    expect(a.text()).toContain("Couldn't read the history");
  });

  it('copes with no temperature, no graphics and no battery', async () => {
    reply = { step: MIN, points: [[T, 10, null, null, null, 40, null, null]] };
    const { el, text } = await render();
    expect(text()).toContain('No temperature readings.');
    expect(text()).not.toContain('Graphics');
    expect(text()).not.toContain('Battery');
    expect(el.querySelectorAll('app-history-chart .plot svg')).toHaveLength(2);
  });
});
