import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CONNECTION, Session } from './session';
import type { MixerApp } from './protocol';
import { SoundByApp } from './sound-by-app';

const row = (app: string, volume = 50, muted = false, active = true): MixerApp => ({ app, name: app.toUpperCase(), volume, muted, active });

describe('SoundByApp', () => {
  const state = signal<string>('online');
  let send: ReturnType<typeof vi.fn>;
  let reply: unknown;
  let failSet: string | null;
  let failMute: string | null;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    reply = [row('chrome', 40), row('idle', 10, false, false), row('<b>x</b>', 20)];
    failSet = null; failMute = null;
    send = vi.fn(async (cmd: string) => {
      if (cmd === 'mixer.list') { if (reply instanceof Error) throw reply; return reply; }
      if (cmd === 'mixer.mute') { if (failMute) throw new Error(failMute); return true; }
      if (cmd === 'mixer.set' && failSet) throw new Error(failSet);
      return {};
    });
    TestBed.configureTestingModule({
      providers: [{ provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render() {
    const f = TestBed.createComponent(SoundByApp);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, session: TestBed.inject(Session) };
  }
  const calls = (c: string) => send.mock.calls.filter((x) => x[0] === c).length;
  const setCalls = () => send.mock.calls.filter((x) => x[0] === 'mixer.set');
  const slider = (el: HTMLElement, i: number) => el.querySelectorAll('input[type=range]')[i] as HTMLInputElement;
  const drag = (el: HTMLElement, i: number, v: number) => { const s = slider(el, i); s.value = String(v); s.dispatchEvent(new Event('input')); };

  it('lists once on open, then every 2 s; stops on destroy', async () => {
    const { f } = await render();
    expect(calls('mixer.list')).toBe(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls('mixer.list')).toBe(3);
    f.destroy();
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls('mixer.list')).toBe(3);
  });

  it('stops when the link drops', async () => {
    await render();
    state.set('reconnecting');
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls('mixer.list')).toBe(1);
  });

  it('does not overlap polls', async () => {
    let release!: () => void;
    send.mockImplementation((cmd: string) => cmd === 'mixer.list' ? new Promise((r) => { release = () => r([]); }) : Promise.resolve({}));
    const f = TestBed.createComponent(SoundByApp);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls('mixer.list')).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    f.destroy();
  });

  it('a failed poll keeps the rows and shows no toast', async () => {
    const { f, el, session } = await render();
    reply = new Error('Connection lost.');
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(el.querySelectorAll('.row').length).toBe(3);
    expect(session.notice()).toBeNull();
  });

  it('null hides the card and stops polling after the first null', async () => {
    reply = null;
    const { el } = await render();
    await vi.advanceTimersByTimeAsync(10000);
    expect(el.textContent).not.toContain('Sound by app');
    expect(calls('mixer.list')).toBe(1);
  });

  it('an empty list says nothing is making sound', async () => {
    reply = [];
    const { el } = await render();
    expect(el.textContent).toContain('Sound by app');
    expect(el.textContent).toContain('Nothing is making sound right now.');
  });

  it('renders rows with active first, names as text, labelled faders and mute buttons', async () => {
    const { el } = await render();
    const rows = [...el.querySelectorAll('.row')] as HTMLElement[];
    expect(rows.length).toBe(3);
    expect(rows[2].classList.contains('idle')).toBe(true);
    expect(rows[1].textContent).toContain('<B>X</B>');
    expect(el.querySelector('b b')).toBeNull();
    expect(rows[0].querySelector('.mute')!.getAttribute('aria-label')).toBe('Mute CHROME');
    expect(rows[0].querySelector('.mute')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('moving a fader sends mixer.set throttled per program', async () => {
    const { el } = await render();
    drag(el, 0, 60); drag(el, 0, 61); drag(el, 0, 62);
    expect(setCalls().length).toBe(1);
    expect(setCalls()[0].slice(0, 2)).toEqual(['mixer.set', { app: 'chrome', level: 60 }]);
    await vi.advanceTimersByTimeAsync(100);
    expect(setCalls().length).toBe(2);
    expect(setCalls()[1][1]).toEqual({ app: 'chrome', level: 62 });
  });

  it('a poll inside 1.5 s of the last change keeps the local value; a later one follows the laptop', async () => {
    const { f, el } = await render();
    await vi.advanceTimersByTimeAsync(1500);
    drag(el, 0, 80); // at t=1500; poll at 2000 is 500 ms later
    await vi.advanceTimersByTimeAsync(500);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('80');
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('40');
  });

  it('mute sends mixer.mute and shows the returned state', async () => {
    const { f, el } = await render();
    (el.querySelector('.mute') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(send).toHaveBeenCalledWith('mixer.mute', { app: 'chrome' }, undefined);
    const b = el.querySelector('.mute')!;
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(b.getAttribute('aria-label')).toBe('Unmute CHROME');
  });

  it('a failed mixer.set shows a red toast and refreshes', async () => {
    const { el, session } = await render();
    failSet = "That program isn't playing sound any more.";
    const before = calls('mixer.list');
    drag(el, 0, 70);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.notice()).toEqual({ text: failSet, bad: true });
    expect(calls('mixer.list')).toBe(before + 1);
  });
  it('a finger held still for over 3 s keeps the slider; after release it follows the laptop 1.5 s later', async () => {
    const { f, el } = await render();
    const row = el.querySelectorAll('.row')[0];
    row.dispatchEvent(new Event('pointerdown'));
    drag(el, 0, 80);
    await vi.advanceTimersByTimeAsync(4000); // two polls, no input events
    f.detectChanges();
    expect(slider(el, 0).value).toBe('80');
    row.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(1000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('80');
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('40');
  });

  it('two programs have independent throttles', async () => {
    const { el } = await render();
    drag(el, 0, 60); drag(el, 1, 30);
    expect(setCalls().map((c) => c[1])).toEqual([{ app: 'chrome', level: 60 }, { app: '<b>x</b>', level: 30 }]);
  });

  it('a second tap on Mute while the first is in flight is ignored', async () => {
    const { f, el } = await render();
    const b = el.querySelector('.mute') as HTMLButtonElement;
    b.click(); b.click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(calls('mixer.mute')).toBe(1);
  });

  it('a failed mixer.mute toasts red, leaves the state and refreshes', async () => {
    const { f, el, session } = await render();
    failMute = "That program isn't playing sound any more.";
    const before = calls('mixer.list');
    (el.querySelector('.mute') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(session.notice()).toEqual({ text: failMute, bad: true });
    expect(el.querySelector('.mute')!.getAttribute('aria-pressed')).toBe('false');
    expect(calls('mixer.list')).toBe(before + 1);
  });

  it('a refresh requested while a poll is in flight runs once after it', async () => {
    const { el } = await render();
    let release!: () => void;
    send.mockImplementation((cmd: string) => cmd === 'mixer.list' ? new Promise((r) => { release = () => r([row('chrome', 40)]); }) : cmd === 'mixer.set' ? Promise.reject(new Error('gone')) : Promise.resolve(true));
    await vi.advanceTimersByTimeAsync(2000); // poll starts and hangs
    const during = calls('mixer.list');
    drag(el, 0, 70); // set fails -> refresh(true) while busy
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('mixer.list')).toBe(during);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('mixer.list')).toBe(during + 1);
  });

  it('a release outside the row (window pointerup) releases the held row, and listeners go away on destroy', async () => {
    const { f, el } = await render();
    el.querySelectorAll('.row')[0].dispatchEvent(new Event('pointerdown'));
    drag(el, 0, 80);
    await vi.advanceTimersByTimeAsync(4000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('80'); // still held
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(1000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('80'); // hold-off after release
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('40');
    // pointercancel does the same
    el.querySelectorAll('.row')[0].dispatchEvent(new Event('pointerdown'));
    drag(el, 0, 90);
    window.dispatchEvent(new Event('pointercancel'));
    await vi.advanceTimersByTimeAsync(4000);
    f.detectChanges();
    expect(slider(el, 0).value).toBe('40');
    const remove = vi.spyOn(window, 'removeEventListener');
    f.destroy();
    expect(remove.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['pointerup', 'pointercancel']));
  });

  it('row order is frozen while a row is held and follows activity again after release', async () => {
    const { f, el } = await render();
    const names = () => [...el.querySelectorAll('.row .mute')].map((x) => x.getAttribute('aria-label')?.replace(/^(Un)?[Mm]ute /, ''));
    expect(names()).toEqual(['CHROME', '<B>X</B>', 'IDLE']);
    el.querySelectorAll('.row')[0].dispatchEvent(new Event('pointerdown'));
    reply = [row('chrome', 40, false, false), row('idle', 10, false, true), row('<b>x</b>', 20), row('new', 5)];
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(names()).toEqual(['CHROME', '<B>X</B>', 'IDLE', 'NEW']); // chrome kept its place; the new program is last
    window.dispatchEvent(new Event('pointerup'));
    f.detectChanges();
    expect(names()).toEqual(['IDLE', '<B>X</B>', 'NEW', 'CHROME']);
  });
});
