import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { AlertsCard } from './alerts-card';
import { CpuGuidePrefs, CpuTempGuide } from './cpu-temp-guide';
import { StatsPage } from './pages/stats.page';
import type { Stats } from './protocol';
import { CONNECTION, Session } from './session';
import { Sheets } from './sheet';
import { WATCH_PLUGIN } from './watch';
import { fakeConn, fakePlugin } from './watch.fake';

const URL = 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases';
const TIMEOUT = 'The laptop took too long to respond.';
const stats = (temp: number | null): Stats => ({
  ts: 0, cpu: { load: 5, temp, power: null }, ram: { used: 1, total: 2 }, gpu: null, disk: null,
  net: { rx: 0, tx: 0 }, battery: null, procs: [],
});

describe('CPU temperature guide', () => {
  let conn: ReturnType<typeof fakeConn> & { history: ReturnType<typeof signal<Stats[]>> };
  let send: ReturnType<typeof vi.fn>;
  let lhm: unknown;
  let fail: string | null;
  let cpuTemp: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem('pairing', '{"url":"ws://192.168.1.20:8787","id":"0123456789ab","key":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}');
    lhm = 'off';
    fail = null;
    cpuTemp = false;
    send = vi.fn(async (cmd: string) => {
      if (cmd === 'sensors.get') { if (fail) throw new Error(fail); return { lhm }; }
      if (cmd === 'alerts.get') {
        const on = { on: true, limit: 90 };
        return { settings: { hot: on, low: on, charged: on, power: { on: true } }, cpuTemp, gpuTemp: true };
      }
      return undefined;
    });
    conn = { ...fakeConn(send as never), history: signal<Stats[]>([]) };
    conn.stats.set(stats(null));
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: CONNECTION, useValue: conn }, { provide: WATCH_PLUGIN, useValue: fakePlugin() }] });
  });
  afterEach(() => { vi.useRealTimers(); document.documentElement.classList.remove('sheet-open'); });

  let f: { nativeElement: HTMLElement; detectChanges(): void; destroy(): void };
  let el: HTMLElement;
  const flush = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); f.detectChanges(); await vi.advanceTimersByTimeAsync(0); f.detectChanges(); };
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const button = (name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement | undefined;
  const tap = async (name: string) => { button(name)!.click(); await flush(); };
  const asked = () => send.mock.calls.filter((c) => c[0] === 'sensors.get').length;
  const dialog = () => el.querySelector('[role="dialog"]');

  async function guide() {
    const g = TestBed.createComponent(CpuTempGuide);
    f = g; el = g.nativeElement;
    await flush();
    g.componentInstance.open.set(true);
    await flush();
    return g;
  }
  async function statsPage() { f = TestBed.createComponent(StatsPage); el = f.nativeElement; await flush(); }
  async function alertsCard() { f = TestBed.createComponent(AlertsCard); el = f.nativeElement; await flush(); await flush(); }

  it('starts at downloading when nothing answers, and covers the other-devices and address advice', async () => {
    await guide();
    expect(text()).toContain('Set up CPU temperature');
    expect(text()).toContain('.NET Desktop Runtime 10 (x64)');
    expect(text()).toContain('Run as administrator');
    expect(text()).toContain('Options → Remote Web Server → Run');
    expect(text()).toContain('If it is already running, set its address to 127.0.0.1 or all, under Options → Remote Web Server in LibreHardwareMonitor.');
    expect(text()).toContain('Run On Windows Startup');
    expect(text()).toContain('Start Minimized');
    expect(text()).toContain('Minimize To Tray');
    expect(text()).toContain('firewall');
    expect(text()).toContain(URL);
    expect(el.querySelector('a')).toBeNull();
  });

  it('starts at the password step when the laptop says locked', async () => {
    lhm = 'locked';
    await guide();
    expect(text()).toContain('Authentication');
    expect(text()).not.toContain('Download');
    expect(button('Copy the link')).toBeUndefined();
  });

  it('starts at the driver step when there is no temperature', async () => {
    lhm = 'no-temp';
    await guide();
    expect(text()).toContain('PawnIO');
    expect(text()).toContain('as administrator');
    expect(text()).not.toContain('Download');
  });

  it('asks again every 5 s, only while the sheet is open', async () => {
    const g = TestBed.createComponent(CpuTempGuide);
    f = g; el = g.nativeElement;
    await flush(20_000);
    expect(asked()).toBe(0);
    g.componentInstance.open.set(true);
    await flush();
    expect(asked()).toBe(1);
    await flush(5000);
    expect(asked()).toBe(2);
    lhm = 'no-temp';
    await flush(5000);
    expect(text()).toContain('PawnIO');
    g.componentInstance.open.set(false);
    await flush(20_000);
    expect(asked()).toBe(3);
  });

  it('copies the download link to the laptop', async () => {
    await guide();
    await tap('Copy the link to my laptop');
    expect(send).toHaveBeenCalledWith('clip.send', { kind: 'text', text: URL });
    expect(TestBed.inject(Session).notice()?.text).toContain('Ctrl+V');
  });

  it('closes the loop when a reading arrives', async () => {
    await guide();
    conn.stats.set(stats(54));
    await flush();
    expect(text()).toContain('CPU temperature is working');
    expect(text()).not.toContain('Download');
    const n = asked();
    await flush(20_000);
    expect(asked()).toBe(n);
    await tap('Done');
    expect(dialog()).toBeNull();
  });

  it('also closes the loop when the laptop itself says ok', async () => {
    lhm = 'ok';
    await guide();
    expect(text()).toContain('CPU temperature is working');
  });

  it('says to update an old Rabtix program that never answers', async () => {
    fail = TIMEOUT;
    await guide();
    expect(text()).toContain('Update Rabtix on your laptop.');
    expect(text()).not.toContain('open this guide again');
    expect(text()).not.toContain('Download');
  });

  it('does not show answers it does not understand, and recovers', async () => {
    lhm = '<img src=x>';
    await guide();
    expect(text()).toContain("Couldn't check your laptop");
    expect(el.querySelector('img')).toBeNull();
    lhm = 'off';
    await flush(5000);
    expect(text()).toContain('Download');
  });

  it("says it can't reach the laptop, and stops asking", async () => {
    await guide();
    conn.state.set('reconnecting');
    await flush(20_000);
    expect(text()).toContain("Can't reach your laptop");
    expect(asked()).toBe(1);
  });

  it('is offered on Stats only when the temperature is missing', async () => {
    await statsPage();
    await tap('Set up CPU temperature');
    expect(dialog()).not.toBeNull();
    conn.stats.set(stats(50));
    await flush();
    expect(text()).toContain('CPU temperature is working');
    await tap('Done');
    expect(button('Set up CPU temperature')).toBeUndefined();
  });

  it('is not offered on Stats with a temperature or an old laptop', async () => {
    conn.stats.set(stats(61));
    await statsPage();
    expect(button('Set up CPU temperature')).toBeUndefined();
    conn.stats.set(stats(null));
    conn.features.set([]);
    await flush();
    expect(button('Set up CPU temperature')).toBeUndefined();
  });

  it('can be hidden from Stats for good, and still opens from the Alerts card', async () => {
    await statsPage();
    await tap('Set up CPU temperature');
    await tap("Don't show this on Stats again");
    expect(dialog()).toBeNull();
    expect(button('Set up CPU temperature')).toBeUndefined();
    expect(localStorage.getItem('cpu-temp-guide-v1')).not.toBeNull();
    f.destroy();
    await statsPage();
    expect(button('Set up CPU temperature')).toBeUndefined();
    f.destroy();
    await alertsCard();
    await tap('Set up CPU temperature');
    expect(dialog()).not.toBeNull();
    expect(button("Don't show this")).toBeUndefined();
  });

  it('reads the alert settings again when closed from the Alerts card', async () => {
    await alertsCard();
    await tap('Set up CPU temperature');
    cpuTemp = true;
    TestBed.inject(Sheets).closeTop();
    await flush();
    expect(text()).toContain('Watching processor and graphics card.');
    expect(button('Set up CPU temperature')).toBeUndefined();
  });

  it('is not offered in the Alerts card while the temperature is read', async () => {
    cpuTemp = true;
    await alertsCard();
    expect(button('Set up CPU temperature')).toBeUndefined();
  });

  /** Makes every sensors.get from now on wait until the test answers it. */
  function hold() {
    const waiting: { resolve(v: unknown): void; reject(e: Error): void }[] = [];
    const usual = send.getMockImplementation() as (cmd: string) => Promise<unknown>;
    send.mockImplementation((cmd: string) => (cmd === 'sensors.get' ? new Promise((resolve, reject) => waiting.push({ resolve, reject })) : usual(cmd)));
    return waiting;
  }
  const repair = async () => { TestBed.inject(Session).pairingId.set('another-code'); await flush(); };

  it('starts again for a different laptop', async () => {
    await guide();
    hold();
    await repair();
    expect(asked()).toBe(2);
    expect(text()).toContain('Checking your laptop');
  });

  it("drops an earlier laptop's late answer", async () => {
    const waiting = hold();
    await guide();
    await repair();
    waiting[1].resolve({ lhm: 'off' });
    await flush();
    waiting[0].resolve({ lhm: 'locked' });
    await flush();
    expect(text()).toContain('Download');
  });

  it("drops an earlier laptop's late failure", async () => {
    const waiting = hold();
    await guide();
    await repair();
    waiting[0].reject(new Error(TIMEOUT));
    await flush();
    expect(text()).toContain('Checking your laptop');
  });

  it('does not ask again while an answer is still awaited, even after a late one for another laptop', async () => {
    const waiting = hold();
    await guide();
    await flush(5000);
    expect(asked()).toBe(1);
    await repair();
    waiting[0].resolve({ lhm: 'off' });
    await flush(5000);
    expect(asked()).toBe(2);
  });

  it('stops asking when the page goes away', async () => {
    await guide();
    f.destroy();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(asked()).toBe(1);
  });

  it('forgets the last answer when reopened', async () => {
    lhm = 'locked';
    const g = await guide();
    g.componentInstance.open.set(false);
    await flush();
    hold();
    g.componentInstance.open.set(true);
    await flush();
    expect(text()).toContain('Checking your laptop');
    expect(text()).not.toContain('Authentication');
  });

  it("says why the link couldn't be copied", async () => {
    await guide();
    send.mockImplementation(async () => { throw new Error('Not connected to your laptop.'); });
    await tap('Copy the link to my laptop');
    expect(TestBed.inject(Session).notice()).toEqual({ text: 'Not connected to your laptop.', bad: true });
    expect(button('Copy the link to my laptop')!.disabled).toBe(false);
  });

  it('still hides the offer when storage is full', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    try {
      const prefs = TestBed.inject(CpuGuidePrefs);
      expect(() => prefs.hide()).not.toThrow();
      expect(full).toHaveBeenCalled();
      expect(prefs.hidden()).toBe(true);
    } finally { full.mockRestore(); }
  });

  it('keeps asking after "ok" while Stats still shows no temperature', async () => {
    lhm = 'ok';
    await guide();
    lhm = 'off';
    await flush(5000);
    expect(asked()).toBe(2);
    expect(text()).toContain('Download');
  });

  it('does not call a temperature from before a reconnect working', async () => {
    conn.stats.set(stats(54));
    await guide();
    conn.state.set('reconnecting');
    await flush();
    conn.state.set('online');
    await flush();
    expect(text()).not.toContain('CPU temperature is working');
    expect(text()).toContain('Download');
    conn.stats.set(stats(55));
    await flush();
    expect(text()).toContain('CPU temperature is working');
  });

  it('keeps the step on screen through one failed check, not two', async () => {
    await guide();
    fail = 'Connection hiccup.';
    await flush(5000);
    expect(text()).toContain('Download');
    fail = null;
    await flush(5000);
    fail = 'Connection hiccup.';
    await flush(5000);
    expect(text()).toContain('Download');
    await flush(5000);
    expect(text()).toContain("Couldn't check your laptop");
  });

  it('counts a temperature on Stats as readable in the Alerts card, before the laptop\'s recorder catches up', async () => {
    conn.stats.set(stats(55));
    await alertsCard();
    expect(text()).toContain('Watching processor and graphics card.');
    expect(button('Set up CPU temperature')).toBeUndefined();
  });
});
