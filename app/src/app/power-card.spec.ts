import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PowerCard } from './power-card';
import type { PowerInfo } from './protocol';
import { CONNECTION, Session } from './session';

describe('PowerCard', () => {
  const state = signal<string>('online');
  let send: ReturnType<typeof vi.fn>;
  let info: PowerInfo | Error;
  let applyKeep: boolean; // false = the laptop ignores a keepAwake change
  let modeFail: string | null;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    state.set('online');
    info = { keepAwake: false, screen: false, until: null, mode: 'balanced' };
    applyKeep = true; modeFail = null;
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'power.get') { if (info instanceof Error) throw info; return info; }
      if (cmd === 'power.keepAwake' && !(info instanceof Error) && applyKeep) {
        const a = args as { on: boolean; minutes?: number; screen?: boolean };
        info = a.on
          ? { ...info, keepAwake: true, screen: a.screen ?? info.screen, until: a.minutes === undefined ? info.until : a.minutes ? Date.now() + a.minutes * 60000 : null }
          : { ...info, keepAwake: false, screen: false, until: null };
        return info;
      }
      if (cmd === 'power.mode') {
        if (modeFail) throw new Error(modeFail);
        info = { ...(info as PowerInfo), mode: (args as { mode: PowerInfo['mode'] }).mode };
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
    expect(el.textContent).toMatch(/awake until \d{1,2}:\d{2}\s?[ap]m\./i);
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
    info = new Error('nope');
    await tap(f, sw(el, 'Keep awake'));
    expect(session.notice()).toBeNull();
    expect(el.querySelector('[role=switch]')).not.toBeNull();
  });

  it('shows nothing when the very first read fails', async () => {
    info = new Error('nope');
    const { el, session } = await render();
    expect(el.querySelector('section')).toBeNull();
    expect(session.notice()).toBeNull();
  });
});
