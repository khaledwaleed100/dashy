import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PowerCard } from './power-card';
import { describeUntil } from './power-util';
import type { PowerInfo } from './protocol';
import { CONNECTION, Session } from './session';

describe('PowerCard', () => {
  const state = signal<string>('online');
  let send: ReturnType<typeof vi.fn>;
  let info: PowerInfo;
  let applyKeep: boolean; // false = the laptop ignores a keepAwake change
  let modeFail: string | null;
  let getFail: boolean;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    info = { keepAwake: false, screen: false, until: null, mode: 'balanced' };
    applyKeep = true; modeFail = null; getFail = false;
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'power.get') { if (getFail) throw new Error('nope'); return info; }
      if (cmd === 'power.keepAwake' && applyKeep) {
        const a = args as { on: boolean; minutes?: number; screen?: boolean };
        info = a.on
          ? { ...info, keepAwake: true, screen: a.screen ?? info.screen, until: a.minutes === undefined ? info.until : a.minutes ? Date.now() + a.minutes * 60000 : null }
          : { ...info, keepAwake: false, screen: false, until: null };
        return info;
      }
      if (cmd === 'power.mode') {
        if (modeFail) throw new Error(modeFail);
        info = { ...info, mode: (args as { mode: PowerInfo['mode'] }).mode };
        return info;
      }
      return info;
    });
    TestBed.configureTestingModule({
      providers: [{ provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render() {
    const f = TestBed.createComponent(PowerCard);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, session: TestBed.inject(Session) };
  }
  async function tap(f: { detectChanges(): void }, b: Element | null | undefined) {
    (b as HTMLElement).click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
  }
  const calls = (c: string) => send.mock.calls.filter((x) => x[0] === c);
  const sw = (el: HTMLElement, name: string) => [...el.querySelectorAll('[role=switch]')].find((b) => b.textContent?.includes(name));
  const radio = (el: HTMLElement, group: string, name: string) =>
    [...el.querySelectorAll(`[role=radiogroup][aria-label="${group}"] [role=radio]`)].find((b) => b.textContent?.includes(name));

  it('reads once on open, and again after every change', async () => {
    const { f, el } = await render();
    expect(calls('power.get').length).toBe(1);
    await tap(f, sw(el, 'Keep awake'));
    expect(calls('power.get').length).toBe(2);
    await tap(f, radio(el, 'Power mode', 'Best performance'));
    expect(calls('power.get').length).toBe(3);
  });

  it('shows the switch from the read-back and the lid help text', async () => {
    info = { keepAwake: true, screen: false, until: null, mode: 'balanced' };
    const { el } = await render();
    expect(sw(el, 'Keep awake')?.getAttribute('aria-checked')).toBe('true');
    expect(el.textContent).toContain('Closing the lid still puts the laptop to sleep.');
    expect(el.textContent).toContain('Keeping your laptop awake until you turn it off.');
  });

  it('switching on sends minutes 0 by default; off sends on:false', async () => {
    const { f, el } = await render();
    expect(el.querySelector('[aria-label="Keep awake for"]')).toBeNull();
    expect(sw(el, 'Keep screen on')).toBeUndefined();
    await tap(f, sw(el, 'Keep awake'));
    expect(calls('power.keepAwake')[0][1]).toEqual({ on: true, screen: false, minutes: 0 });
    expect(sw(el, 'Keep awake')?.getAttribute('aria-checked')).toBe('true');
    await tap(f, sw(el, 'Keep awake'));
    expect(calls('power.keepAwake')[1][1]).toEqual({ on: false });
    expect(sw(el, 'Keep awake')?.getAttribute('aria-checked')).toBe('false');
  });

  it('the length radios send minutes and the line follows the read-back deadline', async () => {
    const { f, el } = await render();
    await tap(f, sw(el, 'Keep awake'));
    expect(radio(el, 'Keep awake for', 'Until I turn it off')?.getAttribute('aria-checked')).toBe('true');
    await tap(f, radio(el, 'Keep awake for', '1 hour'));
    expect(calls('power.keepAwake')[1][1]).toEqual({ on: true, minutes: 60, screen: false });
    expect(radio(el, 'Keep awake for', '1 hour')?.getAttribute('aria-checked')).toBe('true');
    expect(el.textContent).toContain(describeUntil({ keepAwake: true, until: info.until }, new Date()));
    expect(info.until).not.toBeNull();
    await tap(f, radio(el, 'Keep awake for', '2 hours'));
    expect(calls('power.keepAwake')[2][1]).toEqual({ on: true, minutes: 120, screen: false });
  });

  it('Keep screen on sends no minutes', async () => {
    info = { keepAwake: true, screen: false, until: Date.now() + 3600000, mode: null };
    const { f, el } = await render();
    await tap(f, sw(el, 'Keep screen on'));
    expect(calls('power.keepAwake')[0][1]).toEqual({ on: true, screen: true });
    expect(sw(el, 'Keep screen on')?.getAttribute('aria-checked')).toBe('true');
  });

  it('follows the laptop, not the tap', async () => {
    applyKeep = false;
    const { f, el } = await render();
    await tap(f, sw(el, 'Keep awake'));
    expect(sw(el, 'Keep awake')?.getAttribute('aria-checked')).toBe('false');
  });

  it('hides the power mode picker when mode is null', async () => {
    info = { keepAwake: false, screen: false, until: null, mode: null };
    const { el } = await render();
    expect(el.querySelector('[aria-label="Power mode"]')).toBeNull();
  });

  it('power mode follows the returned mode', async () => {
    const { f, el } = await render();
    expect(radio(el, 'Power mode', 'Balanced')?.getAttribute('aria-checked')).toBe('true');
    await tap(f, radio(el, 'Power mode', 'Best performance'));
    expect(calls('power.mode')[0][1]).toEqual({ mode: 'performance' });
    expect(radio(el, 'Power mode', 'Best performance')?.getAttribute('aria-checked')).toBe('true');
    expect(radio(el, 'Power mode', 'Balanced')?.getAttribute('aria-checked')).toBe('false');
  });

  it('a refused power mode toasts the message and re-reads', async () => {
    modeFail = "This laptop doesn't allow changing the power mode from here.";
    const { f, el, session } = await render();
    await tap(f, radio(el, 'Power mode', 'Best performance'));
    expect(session.notice()?.text).toBe(modeFail);
    expect(session.notice()?.bad).toBe(true);
    expect(calls('power.get').length).toBe(2);
    expect(radio(el, 'Power mode', 'Balanced')?.getAttribute('aria-checked')).toBe('true');
  });

  it('a failed power.get shows no toast and keeps what is shown', async () => {
    const { f, el, session } = await render();
    getFail = true;
    await tap(f, sw(el, 'Keep awake'));
    expect(calls('power.keepAwake').length).toBe(1);
    expect(session.notice()).toBeNull();
    expect(el.querySelector('section')).not.toBeNull();
    expect(sw(el, 'Keep awake')).toBeDefined();
  });

  it('shows nothing when the very first read fails', async () => {
    getFail = true;
    const { el, session } = await render();
    expect(el.querySelector('section')).toBeNull();
    expect(session.notice()).toBeNull();
  });

  it('a tap while a change is in flight is ignored', async () => {
    let release!: () => void;
    const base = send.getMockImplementation() as (c: string, a?: Record<string, unknown>) => Promise<unknown>;
    send.mockImplementation((cmd: string, args?: Record<string, unknown>) =>
      cmd === 'power.keepAwake' ? new Promise((r) => { release = () => r(base(cmd, args)); }) : base(cmd, args));
    const { f, el } = await render();
    const b = sw(el, 'Keep awake') as HTMLElement;
    b.click(); b.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('power.keepAwake').length).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
  });

  it.each([
    [3_600_000, '1 hour'],
    [7_000_000, '2 hours'],
    [null, 'Until I turn it off'],
  ])('a read-back deadline of %s selects %s', async (ms, label) => {
    info = { keepAwake: true, screen: false, until: ms === null ? null : Date.now() + ms, mode: 'balanced' };
    const { el } = await render();
    for (const o of ['1 hour', '2 hours', 'Until I turn it off'])
      expect(radio(el, 'Keep awake for', o)?.getAttribute('aria-checked')).toBe(String(o === label));
  });

  it('re-reads once just after the deadline, re-arms from each read, and stops on destroy', async () => {
    info = { keepAwake: true, screen: false, until: Date.now() + 60_000, mode: 'balanced' };
    const { f, el } = await render();
    expect(calls('power.get').length).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls('power.get').length).toBe(1); // not yet: one second of grace
    info = { keepAwake: false, screen: false, until: null, mode: 'balanced' }; // the laptop released at the deadline
    await vi.advanceTimersByTimeAsync(1000);
    f.detectChanges();
    expect(calls('power.get').length).toBe(2);
    expect(sw(el, 'Keep screen on')).toBeUndefined(); // no stale Keep screen on switch
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls('power.get').length).toBe(2); // off: nothing armed
    // a new deadline arms again; destroy clears it
    info = { keepAwake: true, screen: false, until: Date.now() + 30_000, mode: 'balanced' };
    await tap(f, sw(el, 'Keep awake'));
    const n = calls('power.get').length;
    f.destroy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls('power.get').length).toBe(n);
  });

  it('a change clears the pending re-read and arms a new one for the new deadline', async () => {
    info = { keepAwake: true, screen: false, until: Date.now() + 60_000, mode: 'balanced' };
    const { f, el } = await render();
    await tap(f, radio(el, 'Keep awake for', '2 hours'));
    const n = calls('power.get').length;
    await vi.advanceTimersByTimeAsync(61_000); // the old deadline passes: no extra read
    expect(calls('power.get').length).toBe(n);
    await vi.advanceTimersByTimeAsync(2 * 3_600_000 - 61_000);
    expect(calls('power.get').length).toBe(n); // grace second not over yet
    info = { keepAwake: false, screen: false, until: null, mode: 'balanced' };
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls('power.get').length).toBe(n + 1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls('power.get').length).toBe(n + 1);
  });
});
