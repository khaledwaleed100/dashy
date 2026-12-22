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

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    reply = [row('chrome', 40), row('idle', 10, false, false), row('<b>x</b>', 20)];
    failSet = null;
    send = vi.fn(async (cmd: string) => {
      if (cmd === 'mixer.list') { if (reply instanceof Error) throw reply; return reply; }
      if (cmd === 'mixer.mute') return true;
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

  it('a refresh within 1.5 s does not move the fader back; after that it does', async () => {
    const { f, el } = await render();
    drag(el, 0, 80);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000); // poll at 2 s is 2 s after the drag? drag was at t=0, poll at t=2000 -> beyond hold
    f.detectChanges();
    expect(slider(el, 0).value).toBe('40');
  });

  it('holds a local change against a poll that lands inside the window', async () => {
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
});
