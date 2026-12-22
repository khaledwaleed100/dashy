import { Component, DestroyRef, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CONNECTION } from './session';
import { FAST_LINK_NATIVE, FastLink } from './fast-link';

@Component({ selector: 'app-fast-link-user', template: '' })
class User {
  constructor() { inject(FastLink).use(inject(DestroyRef)); }
}

describe('FastLink', () => {
  const state = signal<string>('online');
  let log: string[];
  let hold: ReturnType<typeof vi.fn>;
  let release: ReturnType<typeof vi.fn>;
  let resume: Set<() => void>;
  let hidden = false;

  beforeEach(() => {
    state.set('online'); hidden = false; log = []; resume = new Set();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    hold = vi.fn(async () => { log.push('hold'); return { held: true }; });
    release = vi.fn(async () => { log.push('release'); return { held: false }; });
  });
  afterEach(() => { delete (document as unknown as Record<string, unknown>)['visibilityState']; });

  function setup(native = true) {
    TestBed.configureTestingModule({
      providers: [
        { provide: CONNECTION, useValue: { state } },
        ...(native ? [{ provide: FAST_LINK_NATIVE, useValue: {
          link: { hold, release },
          app: { addListener: async (name: string, fn: () => void) => { expect(name).toBe('resume'); resume.add(fn); return { remove: async () => { resume.delete(fn); } }; } },
        } }] : []),
      ],
    });
  }
  const wait = async () => { TestBed.tick(); await new Promise((r) => setTimeout(r)); };
  async function open() { const f = TestBed.createComponent(User); f.detectChanges(); await wait(); return f; }
  const see = async (h: boolean) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); await wait(); };
  const last = () => log.at(-1);

  it('holds while the page is open and releases on leaving', async () => {
    setup();
    const f = await open();
    expect(last()).toBe('hold');
    f.destroy(); await wait();
    expect(last()).toBe('release');
  });

  it('releases in the background and holds again on return', async () => {
    setup();
    await open();
    await see(true);
    expect(last()).toBe('release');
    await see(false);
    expect(last()).toBe('hold');
  });

  it('holds again on resume, because the phone lets go on pause without hiding the page', async () => {
    setup();
    await open();
    log.length = 0;
    resume.forEach((fn) => fn()); await wait();
    expect(log).toEqual(['hold']);
  });

  it('holds only while the laptop is connected', async () => {
    setup();
    state.set('connecting');
    await open();
    expect(hold).not.toHaveBeenCalled();
    state.set('online'); await wait();
    expect(last()).toBe('hold');
    state.set('reconnecting'); await wait();
    expect(last()).toBe('release');
  });

  it('removes every listener on leaving', async () => {
    setup();
    const f = await open();
    f.destroy(); await wait();
    expect(resume.size).toBe(0);
    log.length = 0;
    await see(true); await see(false);
    state.set('offline'); await wait(); state.set('online'); await wait();
    expect(log).toEqual([]);
  });

  it('ends released when hold() answers after the page was left', async () => {
    let done!: () => void;
    hold.mockImplementation(() => new Promise<{ held: boolean }>((r) => { done = () => r({ held: true }); }));
    setup();
    const f = await open();
    f.destroy(); await wait();
    log.length = 0;
    done(); await wait();
    expect(log).toEqual(['release']);
  });

  it('keeps holding when one page replaces another before the first is gone', async () => {
    setup();
    const a = await open();
    await open();
    a.destroy(); await wait();
    expect(last()).toBe('hold');
    expect(release).not.toHaveBeenCalled();
  });

  it('swallows plugin failures', async () => {
    hold.mockImplementation(() => Promise.reject(new Error('no')));
    release.mockImplementation(() => { throw new Error('no'); });
    setup();
    const f = await open();
    await see(true); await see(false);
    expect(() => f.destroy()).not.toThrow();
    await wait();
  });

  it('does nothing in a browser', async () => {
    setup(false);
    expect(TestBed.inject(FAST_LINK_NATIVE)).toBeNull();
    const add = vi.spyOn(document, 'addEventListener');
    const f = await open();
    expect(add.mock.calls.filter((c) => c[0] === 'visibilitychange')).toHaveLength(0);
    f.destroy();
    add.mockRestore();
  });
});
