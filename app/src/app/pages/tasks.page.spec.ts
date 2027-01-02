import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import type { TaskGroup } from '../protocol';
import { TasksPage } from './tasks.page';

const g = (name: string, cpu: number, mem: number, count = 1, canEnd = true): TaskGroup => ({ name, count, cpu, mem, canEnd });
const LIST = [g('chrome', 12, 900 * 1024 * 1024, 5), g('notepad', 0, 20 * 1024 * 1024), g('node', 3, 60 * 1024 * 1024, 2, false)];

describe('TasksPage', () => {
  const state = signal<string>('online');
  const features = signal<string[]>([]);
  let send: ReturnType<typeof vi.fn>;
  let list: TaskGroup[];

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    features.set([]);
    list = LIST;
    send = vi.fn(async (cmd: string) => (cmd === 'tasks.list' ? list : { ended: 1 }));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), features, badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render() {
    const f = TestBed.createComponent(TasksPage);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, session: TestBed.inject(Session) };
  }
  const cards = (el: HTMLElement) => [...el.querySelectorAll('.task')] as HTMLElement[];
  const names = (el: HTMLElement) => cards(el).map((c) => c.querySelector('.nm')!.textContent!.split(' ·')[0].trim());
  const listCalls = () => send.mock.calls.filter((c) => c[0] === 'tasks.list').length;

  it('shows one card per program with its process count, CPU and memory', async () => {
    const { el } = await render();
    expect(cards(el).length).toBe(3);
    const first = cards(el)[0].textContent!;
    expect(first).toContain('chrome');
    expect(first).toContain('5 processes');
    expect(first).toContain('CPU 12%');
    expect(first).toContain('900.0 MB');
    expect(cards(el)[2].textContent).not.toContain('processes');
  });

  it('searching and switching to Memory re-orders and filters the list', async () => {
    const { f, el } = await render();
    expect(names(el)).toEqual(['chrome', 'node', 'notepad']);
    (el.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelectorAll('[role="radio"]')[1].getAttribute('aria-checked')).toBe('true');
    expect(names(el)).toEqual(['chrome', 'node', 'notepad']);
    const input = el.querySelector('input[aria-label="Search running programs"]') as HTMLInputElement;
    input.value = 'NO'; input.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(names(el)).toEqual(['node', 'notepad']);
  });

  it('Bring to front sends tasks.focus with the name and toasts', async () => {
    const { f, el, session } = await render();
    (cards(el)[0].querySelector('.front') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(send).toHaveBeenCalledWith('tasks.focus', { name: 'chrome' }, undefined);
    expect(session.notice()).toEqual({ text: 'Brought chrome to the front', bad: false });
  });

  it('holding End task sends tasks.end, toasts "Closed name" and refreshes; a Windows refusal shows the agent message as a red toast', async () => {
    const { f, el, session } = await render();
    const before = listCalls();
    const hold = cards(el)[2].querySelector('app-hold-button button') as HTMLButtonElement;
    hold.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(1100);
    f.detectChanges();
    expect(send).toHaveBeenCalledWith('tasks.end', { name: 'notepad' }, undefined);
    expect(session.notice()).toEqual({ text: 'Closed notepad', bad: false });
    expect(listCalls()).toBeGreaterThan(before);

    send.mockImplementation(async (cmd: string) => { if (cmd === 'tasks.end') throw new Error("Windows didn't allow closing that program."); return list; });
    cards(el)[2].querySelector('app-hold-button button')!.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(1100);
    expect(session.notice()).toEqual({ text: "Windows didn't allow closing that program.", bad: true });
  });

  it('some parts refused: the toast says Windows kept some open', async () => {
    const { f, el, session } = await render();
    send.mockImplementation(async (cmd: string) => (cmd === 'tasks.end' ? { ended: 2, refused: 1 } : list));
    cards(el)[0].querySelector('app-hold-button button')!.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(1100);
    f.detectChanges();
    expect(session.notice()).toEqual({ text: 'Closed chrome (some parts Windows kept open)', bad: false });
  });

  it('an End that finishes while a poll is in flight queues one more read for as soon as that poll lands', async () => {
    const { f, el } = await render();
    let release!: () => void;
    send.mockImplementation((cmd: string) => cmd === 'tasks.list' ? new Promise((r) => { release = () => r(list); }) : Promise.resolve({ ended: 1 }));
    await vi.advanceTimersByTimeAsync(2000); // the poll starts and stays pending
    const before = listCalls();
    cards(el)[2].querySelector('app-hold-button button')!.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(1100);
    expect(listCalls()).toBe(before); // still just the one in flight
    list = [LIST[0], LIST[2]];
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(listCalls()).toBe(before + 1); // follow-up straight away, not 2 s later
    release();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(names(el)).toEqual(['chrome', 'node']);
  });

  it('the Rabtix row has no End task', async () => {
    const { el } = await render();
    const dashy = cards(el).find((c) => c.textContent!.includes('node'))!;
    expect(dashy.querySelector('app-hold-button')).toBeNull();
    expect(dashy.textContent).toContain('Rabtix');
    expect(cards(el)[0].querySelector('app-hold-button')).toBeTruthy();
  });

  it('polls every 2 s while open and online, and stops when the page is destroyed, the link drops or the app goes offline', async () => {
    const { f } = await render();
    expect(listCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(listCalls()).toBe(4);
    state.set('offline'); f.detectChanges(); await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(6000);
    expect(listCalls()).toBe(4);
    state.set('online'); f.detectChanges(); await vi.advanceTimersByTimeAsync(0);
    expect(listCalls()).toBe(5);
    f.destroy();
    await vi.advanceTimersByTimeAsync(10000);
    expect(listCalls()).toBe(5);
  });

  it('does not start a second poll while the previous answer is still pending', async () => {
    let release!: () => void;
    send.mockImplementation((cmd: string) => cmd === 'tasks.list' ? new Promise((r) => { release = () => r(list); }) : Promise.resolve({}));
    await render();
    await vi.advanceTimersByTimeAsync(8000);
    expect(listCalls()).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(2000);
    expect(listCalls()).toBe(2);
  });

  it('a failed poll keeps the last list on screen', async () => {
    const { f, el } = await render();
    send.mockImplementation(async () => { throw new Error('timeout'); });
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(cards(el).length).toBe(3);
  });

  it('an older laptop shows no filter, labels or Details', async () => {
    const { el } = await render();
    expect(el.textContent).not.toContain('No window');
    expect(el.textContent).not.toContain('Details');
  });

  it('labels programs, filters to those with no window, and opens one with its details and buttons', async () => {
    features.set(['hidden']);
    const info = { name: 'updater', running: true, window: false, windows: false, odd: false, ignored: false, folder: 'C:\\Temp', publisher: null, signature: 'unsigned', startup: true, cpu: 45, mem: 400 * 1024 * 1024, gpu: null, normal: { cpu: 2, mem: 100 * 1024 * 1024, gpu: 0 } };
    list = [{ ...g('chrome', 12, 1), window: true }, { ...g('svchost', 1, 1), window: false, odd: true }, { ...g('updater', 45, 1), window: false }, { ...g('csrss', 0, 1), window: false, windows: true }];
    send.mockImplementation(async (cmd: string) => (cmd === 'tasks.list' ? list : cmd === 'tasks.info' ? info : cmd === 'tasks.scan' ? { result: 'off' } : undefined));
    const { f, el } = await render();
    expect(el.textContent).toContain('Part of Windows');
    expect(el.textContent).toContain('Uses a Windows name from an unusual place');
    (el.querySelector('[aria-pressed]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(names(el)).toEqual(['updater', 'svchost', 'csrss']);
    (el.querySelector('[aria-label="Details of updater"]') as HTMLButtonElement).click();
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(send).toHaveBeenCalledWith('tasks.info', { name: 'updater' }, 45_000);
    const sheet = el.querySelector('[role="dialog"]')!;
    const text = sheet.textContent!.replace(/\s+/g, ' ');
    for (const part of ['Not signed', 'C:\\Temp', 'Starts with WindowsYes', '45%', '2%', '400.0 MB', 'isn\'t an antivirus']) expect(text.replace('Windows Yes', 'WindowsYes')).toContain(part);
    expect(text.toLowerCase()).not.toContain('virus.');
    const button = (label: string) => [...sheet.querySelectorAll('button')].find((b) => b.textContent!.includes(label))!;
    button('Scan with Windows Defender').click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(sheet.textContent).toContain('Windows Defender is turned off on this laptop.');
    button('This is normal').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledWith('tasks.normal', { name: 'updater', on: true }, undefined);
    expect(sheet.querySelector('app-hold-button')).toBeTruthy();
  });

  it('away from home says so, and asks the laptop for nothing', async () => {
    const conn = TestBed.inject(CONNECTION) as unknown as { route?: () => string };
    conn.route = () => 'away';
    const { el } = await render();
    await vi.advanceTimersByTimeAsync(5000);
    expect(el.textContent).toContain('This works at home only.');
    expect(cards(el)).toEqual([]);
    expect(listCalls()).toBe(0);
  });
});
