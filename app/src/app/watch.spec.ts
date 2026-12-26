import { TestBed } from '@angular/core/testing';
import config from '../../capacitor.config';
import { CONNECTION, Session } from './session';
import { WATCH_PLUGIN, Watch, type WatchStatus } from './watch';
import { fakeConn, fakePlugin } from './watch.fake';

const PAIR = { url: 'ws://192.168.1.20:8787', id: '0123456789ab', key: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' };

describe('Watch', () => {
  let plugin: ReturnType<typeof fakePlugin>;
  beforeEach(() => {
    localStorage.clear();
    plugin = fakePlugin();
    TestBed.configureTestingModule({ providers: [{ provide: WATCH_PLUGIN, useValue: plugin }, { provide: CONNECTION, useValue: fakeConn() }] });
  });
  const session = () => TestBed.inject(Session);
  const watch = () => TestBed.inject(Watch);
  const settle = () => new Promise((r) => setTimeout(r));
  const pair = () => localStorage.setItem('pairing', JSON.stringify(PAIR));

  it('the native log of plugin calls is off, so the code is never logged', () => {
    expect(config.loggingBehavior).toBe('none');
  });

  it('asks for permission before starting', async () => {
    pair();
    localStorage.setItem('laptop-name', 'DESK');
    await watch().enable();
    expect(plugin.calls).toEqual(['askNotifications', 'start', 'status']);
    expect(plugin.start).toHaveBeenCalledWith({ ...PAIR, name: 'DESK' });
    expect(watch().on()).toBe(true);
  });

  it('stays off with a clear line when notifications are refused', async () => {
    pair();
    plugin.set({ notifications: false });
    await watch().enable();
    expect(plugin.start).not.toHaveBeenCalled();
    expect(watch().on()).toBe(false);
    expect(watch().problem()).toContain('Alerts stay off');
  });

  it("shows the phone's own reason when it can't start", async () => {
    pair();
    plugin.start.mockRejectedValueOnce(new Error("Android didn't let alerts start. Open Rabtix and try again."));
    await watch().enable();
    expect(watch().problem()).toBe("Android didn't let alerts start. Open Rabtix and try again.");
    expect(watch().busy()).toBe(false);
  });

  it('looks every second after a start until the laptop answers', async () => {
    vi.useFakeTimers();
    pair();
    plugin.start.mockImplementationOnce(async () => { plugin.set({ state: 'stopped' }); }); // the service isn't up yet
    await watch().enable();
    expect(watch().settling()).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(watch().settling()).toBe(true);
    plugin.set({ state: 'watching' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(watch().settling()).toBe(false);
    plugin.status.mockClear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(plugin.status).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('gives up looking after ten seconds', async () => {
    vi.useFakeTimers();
    pair();
    plugin.start.mockImplementationOnce(async () => { plugin.set({ state: 'connecting' }); });
    await watch().enable();
    plugin.status.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watch().settling()).toBe(false);
    expect(plugin.status).toHaveBeenCalledTimes(10);
    vi.useRealTimers();
  });

  it('reads the state again when a start fails', async () => {
    pair();
    plugin.start.mockImplementationOnce(async () => { plugin.set({ state: 'stopped' }); throw new Error('No.'); });
    await watch().enable();
    expect(watch().status()?.state).toBe('stopped');
    expect(watch().problem()).toBe('No.');
  });

  it('takes a state it does not know as connecting', async () => {
    plugin.set({ state: 'dancing' as never });
    await watch().refresh();
    expect(watch().status()?.state).toBe('connecting');
  });

  it('stays on, with advice, when turning off fails', async () => {
    plugin.set({ state: 'watching' });
    await watch().refresh();
    plugin.stop.mockRejectedValueOnce(new Error('ENOSPC'));
    await watch().disable();
    expect(watch().on()).toBe(true);
    expect(watch().problem()).toBe("Couldn't turn alerts off. Free some space on your phone and try again.");
  });

  it('says so when unpairing could not stop the service', async () => {
    plugin.set({ state: 'watching' });
    plugin.stop.mockRejectedValueOnce(new Error('ENOSPC'));
    session().unpair();
    await settle();
    expect(session().notice()?.text).toContain("Couldn't turn alerts off.");
  });

  it('disable stops', async () => {
    plugin.set({ state: 'watching', running: true });
    await watch().disable();
    expect(plugin.calls).toEqual(['stop', 'status']);
    expect(watch().on()).toBe(false);
  });

  it('never starts by itself from reading the state', async () => {
    pair();
    plugin.set({ state: 'unreachable' });
    await watch().refresh();
    expect(plugin.start).not.toHaveBeenCalled();
    expect(watch().on()).toBe(true);
  });

  it('unpairing stops the service', async () => {
    pair();
    session().unpair();
    await settle();
    expect(plugin.stop).toHaveBeenCalled();
  });

  it('pairing again while on restarts it with the new details', async () => {
    plugin.set({ state: 'watching' });
    session().pairWith({ url: 'ws://10.0.0.9:8787', id: '0123456789ab', key: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' }, 'NEW');
    await settle();
    expect(plugin.start).toHaveBeenCalledWith({ url: 'ws://10.0.0.9:8787', id: '0123456789ab', key: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', name: 'NEW' });
  });

  it('pairing again after the laptop refused the code turns alerts back on', async () => {
    plugin.set({ state: 'refused' });
    session().pairWith(PAIR);
    await settle();
    expect(plugin.start).toHaveBeenCalledWith({ ...PAIR, name: '' });
  });

  const refusedByApp = async () => {
    const conn = TestBed.inject(CONNECTION) as unknown as ReturnType<typeof fakeConn>;
    session();
    TestBed.tick();
    conn.badCode.set(true);
    TestBed.tick();
    await settle();
  };

  it('a refused code noticed by the app: the service stops, and scanning again turns alerts back on', async () => {
    pair();
    plugin.set({ state: 'refused' });
    await refusedByApp();
    expect(plugin.stop).toHaveBeenCalled();
    expect(localStorage.getItem('alerts-wanted')).toBe('1');
    session().pairWith({ url: 'ws://10.0.0.9:8787', id: '0123456789ab', key: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' });
    await settle();
    expect(plugin.start).toHaveBeenCalledWith({ url: 'ws://10.0.0.9:8787', id: '0123456789ab', key: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', name: '' });
    expect(localStorage.getItem('alerts-wanted')).toBeNull();
  });

  it('a refused code after Off in the notification leaves alerts off', async () => {
    pair();
    plugin.set({ state: 'off' });
    await refusedByApp();
    session().pairWith(PAIR);
    await settle();
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it('a manual unpair forgets that alerts were wanted', async () => {
    localStorage.setItem('alerts-wanted', '1');
    session().unpair();
    await settle();
    session().pairWith(PAIR);
    await settle();
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it('a start error survives looking again', async () => {
    pair();
    plugin.start.mockRejectedValueOnce(new Error("Android didn't let alerts start."));
    const a = watch().enable(), b = watch().refresh();
    await a;
    await b;
    expect(watch().problem()).toBe("Android didn't let alerts start.");
  });

  it('the refused-permission line goes once notifications are allowed', async () => {
    plugin.set({ notifications: false });
    await watch().enable();
    plugin.set({ notifications: true });
    await watch().refresh();
    expect(watch().problem()).toBe('');
  });

  it('says so when a re-pair could not restart alerts', async () => {
    plugin.set({ state: 'watching' });
    plugin.start.mockRejectedValueOnce(new Error("Android didn't let alerts start."));
    session().pairWith(PAIR);
    await settle();
    expect(session().notice()?.text).toBe("Android didn't let alerts start.");
  });

  it('a permission answer that comes after unpairing starts nothing', async () => {
    pair();
    let answer!: (s: WatchStatus) => void;
    plugin.askNotifications.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const enabling = watch().enable();
    await settle();
    session().unpair();
    answer({ running: false, state: 'off', notifications: true, batteryUnrestricted: true });
    await enabling;
    await settle();
    expect(plugin.start).not.toHaveBeenCalled();
    expect(watch().on()).toBe(false);
  });

  it('pairing while alerts are off starts nothing', async () => {
    session().pairWith(PAIR);
    await settle();
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it('does nothing in a browser', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: fakeConn() }] });
    expect(watch().supported).toBe(false);
    await watch().enable();
    await watch().disable();
    expect(watch().status()).toBeNull();
  });
});
