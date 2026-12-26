import { TestBed } from '@angular/core/testing';
import { CONNECTION, Session } from './session';
import { StartupCard } from './startup-card';
import { fakeConn } from './watch.fake';

describe('Start with Windows card', () => {
  let conn: ReturnType<typeof fakeConn>;
  let send: ReturnType<typeof vi.fn>;
  let get: () => Promise<unknown>;
  let set: (on: boolean) => Promise<unknown>;
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    get = async () => ({ supported: true, on: false });
    set = async (on) => ({ supported: true, on });
    send = vi.fn((cmd: string, args?: Record<string, unknown>) => (cmd === 'startup.get' ? get() : set((args as { on: boolean }).on)));
    conn = fakeConn(send as never);
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: conn }] });
  });
  afterEach(() => vi.useRealTimers());

  let f: ReturnType<typeof TestBed.createComponent<StartupCard>>;
  let el: HTMLElement;
  const flush = async () => { await vi.advanceTimersByTimeAsync(0); f.detectChanges(); await vi.advanceTimersByTimeAsync(0); f.detectChanges(); };
  async function render() { f = TestBed.createComponent(StartupCard); el = f.nativeElement; f.detectChanges(); await flush(); }
  const sw = () => el.querySelector<HTMLButtonElement>('[role=switch]')!;
  const calls = (c: string) => send.mock.calls.filter((x) => x[0] === c);

  it('waits longer than the laptop does', async () => {
    await render();
    sw().click();
    await flush();
    for (const c of send.mock.calls) expect(c[2]).toBeGreaterThan(12_000);
  });

  it("follows the laptop's answer, not the tap", async () => {
    let answer!: (v: unknown) => void;
    set = () => new Promise((r) => { answer = r; });
    await render();
    sw().click();
    await flush();
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(sw().disabled).toBe(true);
    sw().click();
    expect(calls('startup.set').length).toBe(1);
    answer({ supported: true, on: true });
    await flush();
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().disabled).toBe(false);
  });

  it('says why and reads again when it fails', async () => {
    set = async () => { throw new Error('Move the Rabtix folder out of the temporary folder first.'); };
    await render();
    sw().click();
    await flush();
    expect(TestBed.inject(Session).notice()?.text).toBe('Move the Rabtix folder out of the temporary folder first.');
    expect(calls('startup.get').length).toBe(2);
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('is hidden on a laptop that cannot do it', async () => {
    get = async () => ({ supported: false, on: false });
    await render();
    expect(el.querySelector('section')).toBeNull();
  });

  it('explains another Rabtix folder', async () => {
    get = async () => ({ supported: true, on: false, other: true });
    await render();
    expect(el.textContent).toContain('Another Rabtix folder starts with Windows. Turn this on to use this one instead.');
  });

  it('asks an old laptop program for an update', async () => {
    conn.features.set([]);
    await render();
    expect(el.textContent).toContain('Update Rabtix on your laptop to use this.');
    expect(send).not.toHaveBeenCalled();
  });

  it('drops the answer when the laptop changes, and ignores a late one', async () => {
    await render();
    let late!: (v: unknown) => void;
    set = () => new Promise((r) => { late = r; });
    sw().click();
    await flush();
    conn.state.set('connecting');
    await flush();
    late({ supported: true, on: true });
    await flush();
    expect(el.querySelector('[role=switch]')).toBeNull();
    conn.state.set('online');
    await flush();
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(sw().disabled).toBe(false);
  });

  it('reads again on return to the front', async () => {
    await render();
    get = async () => ({ supported: true, on: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });

  it('offers to try again when the laptop did not answer', async () => {
    get = async () => { throw new Error('The laptop took too long to respond.'); };
    await render();
    expect(el.textContent).toContain("Couldn't check this on your laptop.");
    get = async () => ({ supported: true, on: true });
    [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!.click();
    await flush();
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });
});
