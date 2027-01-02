import { TestBed } from '@angular/core/testing';
import { AlertsCard } from './alerts-card';
import type { AlertSettings } from './protocol';
import { CONNECTION, Session } from './session';
import { WATCH_PLUGIN } from './watch';
import { fakeConn, fakePlugin } from './watch.fake';

const defaults = (): AlertSettings => ({ hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: true, limit: 100 }, power: { on: true } });

describe('Alerts card', () => {
  let plugin: ReturnType<typeof fakePlugin>;
  let conn: ReturnType<typeof fakeConn>;
  let send: ReturnType<typeof vi.fn>;
  let settings: AlertSettings;
  let temps: { cpuTemp: boolean; gpuTemp: boolean };
  let answer: ((cmd: string) => Promise<unknown> | undefined);

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem('pairing', '{"url":"ws://192.168.1.20:8787","id":"0123456789ab","key":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}');
    settings = defaults();
    temps = { cpuTemp: true, gpuTemp: true };
    answer = () => undefined;
    plugin = fakePlugin();
    send = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      const own = answer(cmd);
      if (own) return own;
      if (cmd === 'alerts.get') return { settings: structuredClone(settings), temps: temps.cpuTemp || temps.gpuTemp, ...temps };
      if (cmd === 'alerts.set') {
        const patch = (args as { alerts: Record<string, object> }).alerts;
        for (const [k, v] of Object.entries(patch)) Object.assign(settings[k as keyof AlertSettings]!, v);
        return structuredClone(settings);
      }
      return undefined;
    });
    conn = fakeConn(send as never);
    setup(plugin);
  });
  afterEach(() => vi.useRealTimers());
  const setup = (p: unknown) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: conn }, { provide: WATCH_PLUGIN, useValue: p }] });
  };

  let f: ReturnType<typeof TestBed.createComponent<AlertsCard>>;
  let el: HTMLElement;
  const flush = async () => { await vi.advanceTimersByTimeAsync(0); f.detectChanges(); await vi.advanceTimersByTimeAsync(0); f.detectChanges(); };
  async function render() { f = TestBed.createComponent(AlertsCard); el = f.nativeElement; f.detectChanges(); await flush(); }
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const button = (name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement | undefined;
  const tap = async (name: string) => { button(name)!.click(); await flush(); };
  const range = (name: string) => el.querySelector(`input[type=range][aria-label="${name}"]`) as HTMLInputElement;
  const calls = (c: string) => send.mock.calls.filter((x) => x[0] === c);
  const resume = async () => { document.dispatchEvent(new Event('visibilitychange')); await flush(); };
  const checked = (name: string) => button(name)!.getAttribute('aria-checked');

  it('reads the phone state on open and never starts anything by itself', async () => {
    plugin.set({ state: 'unreachable' });
    await render();
    expect(checked('Stay connected in the background')).toBe('true');
    expect(plugin.start).not.toHaveBeenCalled();
    expect(text()).not.toContain('secret-code');
    expect(el.innerHTML).not.toContain('secret-code');
  });

  it('turns alerts on and off', async () => {
    await render();
    await tap('Stay connected in the background');
    expect(plugin.askNotifications).toHaveBeenCalled();
    expect(plugin.start).toHaveBeenCalled();
    expect(checked('Stay connected in the background')).toBe('true');
    await tap('Stay connected in the background');
    expect(plugin.stop).toHaveBeenCalled();
    expect(checked('Stay connected in the background')).toBe('false');
  });

  it('stays off with a line and a way to the setting when refused', async () => {
    plugin.set({ notifications: false });
    await render();
    await tap('Stay connected in the background');
    expect(checked('Stay connected in the background')).toBe('false');
    expect(text()).toContain('Alerts stay off');
    await tap('Open notification settings');
    expect(plugin.openNotificationSettings).toHaveBeenCalled();
  });

  it('reads the state again when the app returns to the front', async () => {
    plugin.set({ state: 'watching' });
    await render();
    expect(checked('Stay connected in the background')).toBe('true');
    plugin.set({ state: 'off' }); // the notification's Off button
    const before = calls('alerts.get').length;
    await resume();
    expect(checked('Stay connected in the background')).toBe('false');
    expect(calls('alerts.get').length).toBe(before + 1);
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it('stops listening once destroyed', async () => {
    await render();
    f.destroy();
    plugin.status.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(plugin.status).not.toHaveBeenCalled();
  });

  it('looks again while the phone is still connecting', async () => {
    plugin.set({ state: 'connecting' });
    await render();
    expect(text()).toContain('Connecting to your laptop');
    plugin.set({ state: 'watching' });
    await vi.advanceTimersByTimeAsync(3000);
    f.detectChanges();
    expect(text()).not.toContain('Connecting to your laptop');
  });

  const warnings: [string, Parameters<ReturnType<typeof fakePlugin>['set']>[0], string][] = [
    ['notifications off', { state: 'watching', notifications: false }, 'Notifications are blocked'],
    ['battery saving', { state: 'watching', batteryUnrestricted: false }, 'Battery saving may stop alerts'],
    ['unreachable', { state: 'unreachable' }, "Your phone can't reach the laptop"],
    ['refused', { state: 'refused' }, 'Your laptop didn\'t accept this phone'],
    ['old laptop', { state: 'old-laptop' }, 'Update Rabtix on your laptop to use alerts.'],
  ];
  for (const [name, status, line] of warnings) {
    it(`warns: ${name}`, async () => {
      plugin.set(status);
      await render();
      expect(text()).toContain(line);
    });
  }

  it('shows stopped alerts with a way to start them again', async () => {
    plugin.set({ state: 'stopped' });
    await render();
    expect(checked('Stay connected in the background')).toBe('true');
    expect(text()).toContain('Alerts have stopped.');
    expect(text()).not.toContain("can't reach");
    await tap('Start again');
    expect(plugin.askNotifications).toHaveBeenCalled();
    expect(plugin.start).toHaveBeenCalled();
  });

  it('shows no warning while a start is settling', async () => {
    plugin.start.mockImplementationOnce(async () => { plugin.set({ state: 'stopped', batteryUnrestricted: false }); });
    await render();
    await tap('Stay connected in the background');
    expect(text()).not.toContain('Alerts have stopped.');
    expect(text()).not.toContain('Battery saving');
    plugin.set({ state: 'unreachable' });
    await vi.advanceTimersByTimeAsync(10_000);
    f.detectChanges();
    expect(text()).toContain("can't reach the laptop");
    expect(text()).toContain('Battery saving');
  });

  it('keeps the switch on when turning off fails', async () => {
    plugin.set({ state: 'watching' });
    await render();
    plugin.stop.mockRejectedValueOnce(new Error('x'));
    await tap('Stay connected in the background');
    expect(checked('Stay connected in the background')).toBe('true');
    expect(text()).toContain('Free some space on your phone');
  });

  it('gives no warnings when all is well', async () => {
    plugin.set({ state: 'watching' });
    await render();
    for (const [, , line] of warnings) expect(text()).not.toContain(line);
  });

  it('opens the battery setting', async () => {
    plugin.set({ state: 'watching', batteryUnrestricted: false });
    await render();
    await tap('Open battery setting');
    expect(plugin.openBatterySettings).toHaveBeenCalled();
  });

  it('in a browser says alerts need the Android app', async () => {
    setup(null);
    await render();
    expect(text()).toContain('Alerts work in the Android app.');
    expect(el.querySelector('button')).toBeNull();
    expect(calls('alerts.get').length).toBe(0);
  });

  it('with an old laptop program says to update it and asks nothing', async () => {
    conn.features.set([]);
    await render();
    expect(text()).toContain('Update Rabtix on your laptop to use alerts.');
    expect(button('Stay connected in the background')!.disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(button('Too hot')).toBeUndefined();
  });

  it('can still turn alerts off with an old laptop program', async () => {
    conn.features.set([]);
    plugin.set({ state: 'old-laptop' });
    await render();
    expect(button('Stay connected in the background')!.disabled).toBe(false);
  });

  it('shows the four kinds, and each switch follows the laptop', async () => {
    await render();
    for (const n of ['Too hot', 'Battery low', 'Charging finished', 'Sleep or shutdown']) expect(checked(n)).toBe('true');
    await tap('Sleep or shutdown');
    expect(calls('alerts.set')[0][1]).toEqual({ alerts: { power: { on: false } } });
    expect(checked('Sleep or shutdown')).toBe('false');
    answer = (c) => (c === 'alerts.set' ? Promise.resolve(defaults()) : undefined); // the laptop keeps it on
    await tap('Battery low');
    expect(checked('Battery low')).toBe('true');
  });

  it('sends a limit only when the slider is released, and shows the reply', async () => {
    await render();
    const r = range('Too hot limit');
    expect([r.min, r.max, r.value]).toEqual(['70', '105', '90']);
    expect([range('Battery low limit').min, range('Battery low limit').max]).toEqual(['5', '50']);
    expect([range('Charging finished limit').min, range('Charging finished limit').max]).toEqual(['60', '100']);
    for (const v of ['95', '99']) { r.value = v; r.dispatchEvent(new Event('input')); }
    await flush();
    expect(calls('alerts.set').length).toBe(0);
    expect(text()).toContain('99 °C');
    answer = (c) => (c === 'alerts.set' ? Promise.resolve({ ...defaults(), hot: { on: true, limit: 97 } }) : undefined);
    r.dispatchEvent(new Event('change'));
    await flush();
    expect(calls('alerts.set').map((c) => c[1])).toEqual([{ alerts: { hot: { limit: 99 } } }]);
    expect(range('Too hot limit').value).toBe('97');
    expect(text()).toContain('97 °C');
  });

  it('puts the slider back when the laptop refuses', async () => {
    await render();
    answer = (c) => (c === 'alerts.set' ? Promise.reject(new Error("Couldn't save the alert settings.")) : undefined);
    const r = range('Battery low limit');
    r.value = '45';
    r.dispatchEvent(new Event('input'));
    r.dispatchEvent(new Event('change'));
    await flush();
    expect(range('Battery low limit').value).toBe('20');
    expect(TestBed.inject(Session).notice()?.text).toBe("Couldn't save the alert settings.");
  });

  it('forgets the laptop answer when the connection is lost, and ignores a late reply', async () => {
    let late!: (v: unknown) => void;
    await render();
    answer = (c) => (c === 'alerts.set' ? new Promise((r) => { late = r; }) : undefined);
    await tap('Too hot');
    conn.state.set('reconnecting');
    await flush();
    expect(button('Too hot')).toBeUndefined();
    expect(text()).toContain("Can't reach your laptop");
    late({ ...defaults(), hot: { on: false, limit: 70 } });
    await flush();
    expect(button('Too hot')).toBeUndefined();
    answer = () => undefined;
    conn.state.set('online');
    await flush();
    expect(checked('Too hot')).toBe('true');
  });

  it('offers to try again when the laptop did not answer', async () => {
    answer = (c) => (c === 'alerts.get' ? Promise.reject(new Error('The laptop took too long to respond.')) : undefined);
    await render();
    expect(text()).toContain("Couldn't read the laptop's alert settings.");
    answer = () => undefined;
    await tap('Try again');
    expect(checked('Too hot')).toBe('true');
  });

  const watched: [boolean, boolean, string][] = [
    [true, true, 'Watching processor and graphics card.'],
    [false, true, "Watching graphics card only. The processor's temperature can't be read."],
    [true, false, "Watching processor only. The graphics card's temperature can't be read."],
    [false, false, 'No temperature available: run LibreHardwareMonitor.'],
  ];
  for (const [cpuTemp, gpuTemp, line] of watched) {
    it(`says what is watched: ${line}`, async () => {
      temps = { cpuTemp, gpuTemp };
      await render();
      expect(text()).toContain(line);
    });
  }

  it('keeps looking for two and a half minutes while connecting', async () => {
    plugin.set({ state: 'connecting' });
    await render();
    for (let i = 0; i < 50; i++) { await vi.advanceTimersByTimeAsync(3000); f.detectChanges(); }
    plugin.set({ state: 'unreachable' });
    for (let i = 0; i < 2; i++) { await vi.advanceTimersByTimeAsync(3000); f.detectChanges(); }
    expect(text()).toContain("can't reach the laptop");
  });

  it('notices Off from the notification while Settings stays open', async () => {
    plugin.set({ state: 'watching' });
    await render();
    plugin.set({ state: 'off' });
    await vi.advanceTimersByTimeAsync(10_000);
    f.detectChanges();
    expect(checked('Stay connected in the background')).toBe('false');
    plugin.status.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(plugin.status).not.toHaveBeenCalled(); // off: nothing to watch for
  });

  const testLines: [string, Parameters<ReturnType<typeof fakePlugin>['set']>[0], string][] = [
    ['connecting', { state: 'connecting' }, "It can't arrive yet: this phone is still connecting to your laptop."],
    ['unreachable', { state: 'unreachable' }, "It may arrive late: this phone can't reach the laptop."],
    ['old laptop', { state: 'old-laptop' }, "It can't arrive: update Rabtix on your laptop."],
    ['blocked', { state: 'watching', notifications: false }, "It can't show: notifications are blocked."],
  ];
  for (const [name, status, line] of testLines) {
    it(`after a test alert says why it can't arrive: ${name}`, async () => {
      plugin.set(status);
      await render();
      await tap('Test alert');
      expect(text()).toContain(line);
      expect(text()).not.toContain('Sent. It should appear');
    });
  }

  it('takes the test result away once the connection to the laptop changes', async () => {
    plugin.set({ state: 'watching' });
    await render();
    await tap('Test alert');
    expect(text()).toContain('Sent. It should appear');
    plugin.set({ state: 'unreachable' });
    await vi.advanceTimersByTimeAsync(10_000);
    f.detectChanges();
    expect(text()).not.toContain('Sent. It should appear');
  });

  it('keeps the live region rendered while it is empty', async () => {
    plugin.set({ state: 'watching' });
    await render();
    expect(el.querySelector('.warns[role=status]')!.textContent).toBe('');
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('');
    expect(css).toContain('.warns');
    expect(css).not.toMatch(/:empty[^{}]*\{[^}]*display:\s*none/);
  });

  it('drops the old laptop\'s answer when the pairing changes', async () => {
    let late!: (v: unknown) => void;
    await render();
    answer = (c) => (c === 'alerts.set' ? new Promise((r) => { late = r; }) : undefined);
    await tap('Too hot');
    settings.hot.limit = 75; // the other laptop's
    TestBed.inject(Session).pairingId.set('another');
    await flush();
    late({ ...defaults(), hot: { on: false, limit: 105 } });
    await flush();
    expect(checked('Too hot')).toBe('true');
    expect(range('Too hot limit').value).toBe('75');
  });

  it('a second change that overtakes the first wins', async () => {
    const replies: ((v: unknown) => void)[] = [];
    await render();
    answer = (c) => (c === 'alerts.set' ? new Promise((r) => { replies.push(r); }) : undefined);
    await tap('Too hot');
    await tap('Battery low');
    replies[1]({ ...defaults(), low: { on: false, limit: 20 } });
    await flush();
    replies[0]({ ...defaults(), hot: { on: false, limit: 90 } });
    await flush();
    expect(checked('Too hot')).toBe('true');
    expect(checked('Battery low')).toBe('false');
  });

  it('offers the test alert only while alerts are on, and confirms it', async () => {
    await render();
    expect(button('Test alert')).toBeUndefined();
    await tap('Stay connected in the background');
    await tap('Test alert');
    expect(calls('alerts.test').length).toBe(1);
    expect(text()).toContain('Sent. It should appear in a few seconds.');
  });

  it('shows the no-window alert only when the laptop has it, and undoes a "this is normal"', async () => {
    await render();
    expect(button('An app with no window')).toBeUndefined();
    let normal = ['updater'];
    send.mockImplementation(async (cmd: string) => {
      if (cmd === 'alerts.get') return { settings: { ...defaults(), hidden: { on: true } }, cpuTemp: true, gpuTemp: true, normal };
      if (cmd === 'tasks.normal') normal = [];
      return undefined;
    });
    f.destroy();
    await render();
    expect(checked('An app with no window')).toBe('true');
    expect(text()).toContain('updater');
    await tap('Undo');
    expect(calls('tasks.normal')[0][1]).toEqual({ name: 'updater', on: false });
    expect(text()).not.toContain('updater');
  });
});
