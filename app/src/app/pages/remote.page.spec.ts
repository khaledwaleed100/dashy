import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PresentationTimer } from '../presentation-timer';
import { CONNECTION, Session } from '../session';
import { RemotePage } from './remote.page';

describe('RemotePage', () => {
  const state = signal<string>('online');
  let send: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    state.set('online');
    send = vi.fn(async () => ({}));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: CONNECTION, useValue: { state, send, sendFast: vi.fn(), stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  function render() {
    const f = TestBed.createComponent(RemotePage);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const btn = (sel: string) => el.querySelector(sel) as HTMLButtonElement;
    return { f, el, btn, session: TestBed.inject(Session) };
  }
  const keys = () => send.mock.calls.filter((c) => c[0] === 'input.key').map((c) => c[1]);

  it('maps each button to its key', async () => {
    const { btn } = render();
    btn('[data-act="next"]').click();
    btn('[data-act="prev"]').click();
    btn('[data-act="black"]').click();
    btn('[data-act="start"]').click();
    btn('[data-act="start-browser"]').click();
    btn('[data-act="end"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(keys()).toEqual([{ key: 'Right' }, { key: 'Left' }, { key: 'b' }, { key: 'F5' }, { key: 'F5', mods: ['ctrl'] }, { key: 'Esc' }]);
  });

  it('Previous and Next carry the big-target class and are labelled', () => {
    const { btn } = render();
    for (const a of ['next', 'prev']) {
      expect(btn(`[data-act="${a}"]`).classList.contains('nav')).toBe(true);
    }
    expect(btn('[data-act="next"]').getAttribute('aria-label')).toBe('Next slide');
    expect(btn('[data-act="prev"]').getAttribute('aria-label')).toBe('Previous slide');
  });

  it('the nav class guarantees 25dvh and 48px', () => {
    render();
    const css = (RemotePage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('');
    expect(css).toMatch(/\.nav(\[_ngcontent-%COMP%\])?\s*\{[^}]*min-height:\s*max\(25dvh,\s*48px\)/);
    const rules = css.split('}').map((r) => r.split('{')).filter((r) => r.length === 2);
    const minH = rules.filter(([sel, body]) => /min-height/.test(body) && /\.(btn|nav)\b/.test(sel));
    expect(minH.length).toBe(1); // only .nav sets min-height; no later .btn rule can shrink it
    expect(minH[0][0]).toMatch(/\.nav/);
    expect(css).not.toMatch(/touch-action:\s*none/);
    expect(css).not.toMatch(/overscroll-behavior/);
  });

  it('a rapid triple tap on Next sends three keys in order', async () => {
    const { btn } = render();
    const n = btn('[data-act="next"]');
    n.click(); n.click(); n.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(keys()).toEqual([{ key: 'Right' }, { key: 'Right' }, { key: 'Right' }]);
  });

  it('a failed key toasts the agent message and the buttons keep working', async () => {
    const { btn, session } = render();
    send.mockRejectedValueOnce(new Error('That key isn\'t allowed.'));
    btn('[data-act="next"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.notice()?.text).toBe('That key isn\'t allowed.');
    expect(btn('[data-act="next"]').disabled).toBe(false);
    btn('[data-act="next"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(keys().length).toBe(2);
  });

  it('Black screen is a switch whose state toggles locally', async () => {
    const { btn, f } = render();
    const b = btn('[data-act="black"]');
    expect(b.getAttribute('role')).toBe('switch');
    expect(b.getAttribute('aria-checked')).toBe('false');
    b.click(); f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('true');
    b.click(); f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('false');
  });

  it('Black screen goes back if the key failed', async () => {
    const { btn, f } = render();
    send.mockRejectedValueOnce(new Error('nope'));
    const b = btn('[data-act="black"]');
    b.click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('false');
  });

  it('shows the help text', () => {
    const { el } = render();
    expect(el.textContent).toContain('Click the slide window on the laptop first if nothing happens.');
  });

  it('timer shows and Start/Pause/Reset work, and keeps running after the page is destroyed', async () => {
    const { f, el, btn } = render();
    const t = TestBed.inject(PresentationTimer);
    expect(el.querySelector('.time')?.textContent).toContain('0:00');
    btn('[data-act="timer"]').click();
    await vi.advanceTimersByTimeAsync(2000);
    f.detectChanges();
    expect(el.querySelector('.time')?.textContent).toContain('0:02');
    expect(btn('[data-act="timer"]').textContent).toContain('Pause');
    f.destroy();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.elapsed()).toBe(4);
    const g = render();
    expect(g.btn('[data-act="timer"]').textContent).toContain('Pause');
    g.btn('[data-act="timer"]').click();
    g.f.detectChanges();
    expect(g.btn('[data-act="timer"]').textContent).toContain('Start');
    g.btn('[data-act="reset"]').click();
    g.f.detectChanges();
    expect(g.el.querySelector('.time')?.textContent).toContain('0:00');
  });

  it('leaving the page sends input.release; hidden and offline do too, without a toast', async () => {
    const { f, session } = render();
    send.mockClear();
    f.destroy();
    expect(send.mock.calls.filter((c) => c[0] === 'input.release').length).toBe(1);
    const g = render();
    send.mockClear();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(send.mock.calls.filter((c) => c[0] === 'input.release').length).toBe(1);
    send.mockRejectedValueOnce(new Error('offline'));
    state.set('offline');
    g.f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(send.mock.calls.filter((c) => c[0] === 'input.release').length).toBe(2);
    expect(session.notice()).toBeNull();
  });

  it('C1c: opening the page while online, and coming back online after a drop, each send input.release', async () => {
    const { f } = render();
    const n = () => send.mock.calls.filter((c) => c[0] === 'input.release').length;
    expect(n()).toBe(1);
    state.set('reconnecting'); f.detectChanges(); await vi.advanceTimersByTimeAsync(0);
    const afterDrop = n();
    state.set('online'); f.detectChanges(); await vi.advanceTimersByTimeAsync(0);
    expect(n()).toBe(afterDrop + 1);
  });

  it('a newer Black screen tap wins over an older failure', async () => {
    let rej!: (e: Error) => void;
    const { btn, f } = render();
    send.mockImplementationOnce(() => new Promise((_, r) => { rej = r; }));
    const b = btn('[data-act="black"]');
    b.click(); b.click(); // on, then off; the first is still pending
    f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('false');
    rej(new Error('x'));
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('false');
  });

  it('a failing second Black screen tap restores the state it started from', async () => {
    const { btn, f } = render();
    const b = btn('[data-act="black"]');
    b.click();
    await vi.advanceTimersByTimeAsync(0);
    send.mockRejectedValueOnce(new Error('x'));
    b.click();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(b.getAttribute('aria-checked')).toBe('true');
  });

  it('removes the visibilitychange listener on destroy', () => {
    const { f } = render();
    f.destroy();
    const n = send.mock.calls.filter((c) => c[0] === 'input.release').length;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(send.mock.calls.filter((c) => c[0] === 'input.release').length).toBe(n);
  });
});
