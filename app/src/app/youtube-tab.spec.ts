import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { YoutubeTab } from './youtube-tab';
import { Session } from './session';
import type { YtAccount, YtBrowser } from './protocol';

const BROWSERS: YtBrowser[] = [
  { id: 'chrome', name: 'Chrome', current: true },
  { id: 'brave', name: 'Brave', current: false },
];
type Push = { account: YtAccount; timedOut: boolean } | null;
const OUT: YtAccount = { signedIn: false, avatar: null, name: null };
const flush = () => new Promise((r) => setTimeout(r));

function setup(opts: { account?: YtAccount; browsers?: YtBrowser[] | Error; push?: Push; version?: string | null } = {}) {
  const agentVersion = signal<string | null>(opts.version === undefined ? '0.3.0' : opts.version); // a new agent unless told otherwise
  const state = signal('online');
  const ytAccount = signal<Push>(opts.push ?? null);
  const send = vi.fn(async (cmd: string, args?: Record<string, unknown>, _timeoutMs?: number) => {
    if (cmd === 'yt.account') return opts.account ?? OUT;
    if (cmd === 'yt.browsers') { if (opts.browsers instanceof Error) throw opts.browsers; return opts.browsers ?? BROWSERS; }
    if (cmd === 'yt.state') return null;
    if (cmd === 'yt.queue') return [];
    return undefined;
  });
  const say = vi.fn();
  TestBed.configureTestingModule({ providers: [{ provide: Session, useValue: { conn: { state, ytAccount, send, agentVersion }, say } }] });
  const fixture = TestBed.createComponent(YoutubeTab);
  fixture.detectChanges();
  const el: HTMLElement = fixture.nativeElement;
  const btn = (label: string) => [...document.body.querySelectorAll('button'), ...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const settle = async () => { await flush(); fixture.detectChanges(); await flush(); fixture.detectChanges(); };
  return { fixture, el, send, say, ytAccount, btn, settle, agentVersion, state };
}

describe('YoutubeTab account card', () => {
  afterEach(() => { vi.useRealTimers(); document.documentElement.classList.remove('sheet-open'); });

  it('shows the step card after Sign in and "Signed in ✓" when the push arrives', async () => {
    const t = setup();
    await t.settle();
    t.btn('Sign in with Google')!.click();
    await t.settle();
    expect(t.send.mock.calls.some((c) => c[0] === 'yt.signin')).toBe(true);
    expect(t.el.textContent).toContain('Sign-in page opened on your laptop');
    expect(t.el.textContent).toContain('Finish signing in there');
    expect(t.el.querySelector('.spinner')).toBeTruthy();
    t.ytAccount.set({ account: { signedIn: true, avatar: 'https://example.com/a.png', name: 'Sam' }, timedOut: false });
    await t.settle();
    expect(t.el.textContent).toContain('Signed in ✓');
    expect(t.el.textContent).toContain('Sam');
    const img = t.el.querySelector('.account img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://example.com/a.png');
    expect(img.getAttribute('alt')).toBe('');
    expect(t.btn('Switch account')).toBeTruthy();
  });

  it('does not render an avatar that is not https', async () => {
    const t = setup({ account: { signedIn: true, avatar: 'javascript:alert(1)', name: null } });
    await t.settle();
    expect(t.el.querySelector('.account img')).toBeNull();
    expect(t.el.textContent).toContain('Signed in ✓');
  });

  it('shows a push that arrived before the page opened', async () => {
    const t = setup({ push: { account: { signedIn: true, avatar: null, name: 'Pat' }, timedOut: false }, account: { signedIn: true, avatar: null, name: 'Pat' } });
    await t.settle();
    expect(t.el.textContent).toContain('Pat');
  });

  it('shows the timeout message with Check again, which asks once and can turn to signed in', async () => {
    const t = setup();
    await t.settle();
    t.btn('Sign in with Google')!.click();
    await t.settle();
    t.ytAccount.set({ account: OUT, timedOut: true });
    await t.settle();
    expect(t.el.textContent).toContain("Didn't see a sign-in yet. Finish it on your laptop, then tap Check again.");
    const before = t.send.mock.calls.filter((c) => c[0] === 'yt.account').length;
    t.send.mockImplementation(async (cmd: string) => (cmd === 'yt.account' ? { signedIn: true, avatar: null, name: 'Kim' } : cmd === 'yt.queue' ? [] : null));
    t.btn('Check again')!.click();
    await t.settle();
    expect(t.send.mock.calls.filter((c) => c[0] === 'yt.account').length).toBe(before + 1);
    expect(t.el.textContent).toContain('Signed in ✓');
  });

  it('sends yt.signin with a 20 s timeout (the laptop may need 15 s to start the browser)', async () => {
    const t = setup();
    await t.settle();
    t.btn('Sign in with Google')!.click();
    await t.settle();
    const call = t.send.mock.calls.find((c) => c[0] === 'yt.signin')!;
    expect(call[2]).toBe(20_000);
  });

  describe('an older agent never pushes the result', () => {
    const polls = (t: ReturnType<typeof setup>) => t.send.mock.calls.filter((c) => c[0] === 'yt.account').length;
    async function waitingFor(t: ReturnType<typeof setup>) {
      await vi.advanceTimersByTimeAsync(50);
      t.btn('Sign in with Google')!.click();
      await vi.advanceTimersByTimeAsync(50);
      t.fixture.detectChanges();
      expect(t.el.textContent).toContain('Finish signing in there');
    }
    it('polls yt.account every 3 s while the step card waits, and a signed-in answer ends the wait', async () => {
      vi.useFakeTimers();
      const t = setup({ version: null });
      await waitingFor(t);
      const base = polls(t);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(polls(t)).toBe(base + 3);
      t.send.mockImplementation(async (cmd: string) => (cmd === 'yt.account' ? { signedIn: true, avatar: null, name: 'Kim' } : cmd === 'yt.queue' ? [] : null));
      await vi.advanceTimersByTimeAsync(3_000);
      t.fixture.detectChanges();
      expect(t.el.textContent).toContain('Signed in ✓');
      const after = polls(t);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(polls(t)).toBe(after); // waiting ended: the timer is gone
    });
    it('a new agent (version known) is not polled: it pushes', async () => {
      vi.useFakeTimers();
      const t = setup({ version: '0.3.0' });
      await waitingFor(t);
      const base = polls(t);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(polls(t)).toBe(base);
    });
    it('stops when the connection drops or the page is destroyed', async () => {
      vi.useFakeTimers();
      const t = setup({ version: null });
      await waitingFor(t);
      t.state.set('reconnecting');
      t.fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(10);
      const base = polls(t);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(polls(t)).toBe(base);
      t.state.set('online');
      t.fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(10);
      const again = polls(t); // reconnecting reads the account once
      await vi.advanceTimersByTimeAsync(3_000);
      expect(polls(t)).toBe(again + 1);
      t.fixture.destroy();
      const gone = polls(t);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(polls(t)).toBe(gone);
    });
  });

  it('no longer polls yt.account every few seconds', async () => {
    vi.useFakeTimers();
    const t = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.send.mock.calls.filter((c) => c[0] === 'yt.account').length).toBe(1);
  });
});

describe('YoutubeTab account freshness', () => {
  it('a read newer than a stored timeout push shows Signed in', async () => {
    const t = setup({ push: { account: OUT, timedOut: true }, account: { signedIn: true, avatar: null, name: 'Lee' } });
    await t.settle();
    expect(t.el.textContent).toContain('Signed in ✓');
  });
  it('a read newer than a stored signed-in push shows Sign in', async () => {
    const t = setup({ push: { account: { signedIn: true, avatar: null, name: 'Lee' }, timedOut: false }, account: OUT });
    await t.settle();
    expect(t.el.textContent).not.toContain('Signed in ✓');
    expect(t.btn('Sign in with Google')).toBeTruthy();
  });
  it('a push arriving during a read wins', async () => {
    const t = setup();
    await t.settle();
    let release!: (v: unknown) => void;
    t.send.mockImplementation(((cmd: string) => (cmd === 'yt.account' ? new Promise((r) => (release = r)) : Promise.resolve(cmd === 'yt.queue' ? [] : null))) as never);
    t.fixture.componentInstance['check']();
    t.ytAccount.set({ account: { signedIn: true, avatar: null, name: 'Zed' }, timedOut: false });
    release(OUT);
    await t.settle();
    expect(t.el.textContent).toContain('Zed');
  });
  it('shows Signed in when the push says signedIn even with timedOut', async () => {
    const t = setup({ push: { account: { signedIn: true, avatar: null, name: 'Q' }, timedOut: true }, account: { signedIn: true, avatar: null, name: 'Q' } });
    await t.settle();
    expect(t.el.textContent).toContain('Signed in ✓');
  });
  it('Check again says so when still signed out', async () => {
    const t = setup({ push: { account: OUT, timedOut: true } });
    await t.settle();
    t.ytAccount.set({ account: OUT, timedOut: true });
    await t.settle();
    t.btn('Check again')!.click();
    await t.settle();
    expect(t.say).toHaveBeenCalledWith('Still not signed in.', false);
  });
  it('sends yt.signin once for a double tap', async () => {
    const t = setup();
    await t.settle();
    const b = t.btn('Sign in with Google')!;
    b.click(); b.click();
    await t.settle();
    expect(t.send.mock.calls.filter((c) => c[0] === 'yt.signin').length).toBe(1);
  });
  it('after a browser change forgets the old account and reads again', async () => {
    const t = setup({ account: { signedIn: true, avatar: null, name: 'Old' } });
    await t.settle();
    expect(t.el.textContent).toContain('Old');
    t.send.mockImplementation(async (cmd: string) => (cmd === 'yt.account' ? OUT : cmd === 'yt.queue' ? [] : null));
    t.btn('Change')!.click();
    await t.settle();
    (document.body.querySelectorAll('[role="radiogroup"] [role="radio"]')[1] as HTMLButtonElement).click();
    await t.settle();
    expect(t.el.textContent).not.toContain('Old');
    expect(t.btn('Sign in with Google')).toBeTruthy();
  });
});

describe('YoutubeTab browser picker', () => {
  afterEach(() => document.documentElement.classList.remove('sheet-open'));

  it('hides the Plays in row when yt.browsers fails', async () => {
    const t = setup({ browsers: new Error('nope') });
    await t.settle();
    expect(t.el.textContent).not.toContain('Plays in');
  });

  it('lists browsers, changes to Brave and shows the separate-window note', async () => {
    const t = setup();
    await t.settle();
    expect(t.el.textContent).toContain('Plays in: Chrome');
    t.btn('Change')!.click();
    await t.settle();
    const group = document.body.querySelector('[role="radiogroup"]')!;
    expect(group.querySelectorAll('[role="radio"]').length).toBe(2);
    expect(document.body.textContent).toContain("Firefox can't be controlled this way, so it isn't listed.");
    (group.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click();
    await t.settle();
    expect(t.send).toHaveBeenCalledWith('yt.setBrowser', { browser: 'brave' }, 15_000);
    expect(t.el.textContent).toContain('Plays in: Brave');
    expect(document.body.textContent).toContain('Opens in a separate Rabtix window of Brave. Sign in to Google there once.');
    expect(group.querySelectorAll('[role="radio"]')[1].getAttribute('aria-checked')).toBe('true');
  });

  it('a failed browser change keeps the old choice and shows the error', async () => {
    const t = setup();
    await t.settle();
    t.send.mockImplementation(async (cmd: string) => { if (cmd === 'yt.setBrowser') throw new Error("That browser isn't installed on this laptop."); return cmd === 'yt.queue' ? [] : null; });
    t.btn('Change')!.click();
    await t.settle();
    const radios = document.body.querySelectorAll('[role="radiogroup"] [role="radio"]');
    (radios[1] as HTMLButtonElement).click();
    await t.settle();
    expect(t.say).toHaveBeenCalledWith("That browser isn't installed on this laptop.", true);
    expect(t.el.textContent).toContain('Plays in: Chrome');
    expect(radios[0].getAttribute('aria-checked')).toBe('true');
    expect(document.body.textContent).not.toContain('Opens in a separate Rabtix window');
  });
});
