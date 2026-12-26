import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { CONNECTION, Session } from './session';
import { PAIR_MESSAGES } from './pair-probe';
import { parsePairing } from './pairing';

const GOOD = '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';

function setup() {
  const conn = { connect: vi.fn(), disconnect: vi.fn(), send: vi.fn(), state: signal('idle'), badCode: signal(false), laptopName: signal<string | null>(null) };
  TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: conn }] });
  return { conn, make: () => TestBed.inject(Session) };
}

describe('Session', () => {
  beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });
  afterEach(() => vi.useRealTimers());

  it('restores a saved pairing and connects once', () => {
    localStorage.setItem('pairing', GOOD);
    const { conn, make } = setup();
    const s = make();
    expect(s.paired()).toBe(true);
    expect(conn.connect).toHaveBeenCalledTimes(1);
  });

  it('treats a broken saved pairing as unpaired', () => {
    localStorage.setItem('pairing', '{oops');
    const { conn, make } = setup();
    expect(make().paired()).toBe(false);
    expect(conn.connect).not.toHaveBeenCalled();
  });

  it('pairs and saves it', () => {
    const { conn, make } = setup();
    const s = make();
    s.pairWith(parsePairing(GOOD)!);
    expect(JSON.parse(localStorage.getItem('pairing')!)).toEqual({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(conn.connect).toHaveBeenCalledWith({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(s.paired()).toBe(true);
  });

  it('unpair disconnects and forgets', () => {
    const { conn, make } = setup();
    const s = make();
    s.pairWith(parsePairing(GOOD)!);
    s.unpair();
    expect(s.paired()).toBe(false);
    expect(localStorage.getItem('pairing')).toBeNull();
    expect(conn.disconnect).toHaveBeenCalled();
  });

  it('run turns a failure into a red toast', async () => {
    const { conn, make } = setup();
    const s = make();
    conn.send.mockRejectedValue(new Error('x'));
    expect(await s.run('a')).toEqual({ ok: false });
    expect(s.notice()).toEqual({ text: 'x', bad: true });
  });

  it('error toasts stay 6 s, others 2.8 s', () => {
    vi.useFakeTimers();
    const s = setup().make();
    s.say('fine');
    vi.advanceTimersByTime(2800);
    expect(s.notice()).toBeNull();
    s.say('bad', true);
    vi.advanceTimersByTime(2800);
    expect(s.notice()).not.toBeNull();
    vi.advanceTimersByTime(3200);
    expect(s.notice()).toBeNull();
  });

  it('pairWith saves the pairing and the laptop name, and connects once', () => {
    const { conn, make } = setup();
    const s = make();
    s.pairWith({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, 'DESK');
    expect(s.laptopName()).toBe('DESK');
    expect(localStorage.getItem('laptop-name')).toBe('DESK');
    expect(JSON.parse(localStorage.getItem('pairing')!)).toEqual({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(s.paired()).toBe(true);
    expect(conn.connect).toHaveBeenCalledTimes(1);
  });

  it('a changed code on the saved pairing unpairs with the old-code message', async () => {
    localStorage.setItem('pairing', GOOD);
    const { conn, make } = setup();
    const s = make();
    TestBed.tick();
    expect(s.paired()).toBe(true);
    conn.badCode.set(true);
    TestBed.tick();
    expect(s.paired()).toBe(false);
    expect(localStorage.getItem('pairing')).toBeNull();
    expect(s.error()).toBe(PAIR_MESSAGES.badCode);
  });

  it('remembers the laptop name; "Your laptop" when unknown', () => {
    localStorage.setItem('pairing', GOOD);
    localStorage.setItem('laptop-name', 'DESK');
    const { conn, make } = setup();
    const s = make();
    expect(s.laptopName()).toBe('DESK');
    conn.laptopName.set('NEW');
    TestBed.tick();
    expect(s.laptopName()).toBe('NEW');
    expect(localStorage.getItem('laptop-name')).toBe('NEW');
    s.unpair();
    expect(s.laptopName()).toBe('Your laptop');
    expect(localStorage.getItem('laptop-name')).toBeNull();
  });
  it('pairWith with only a pairing keeps working and clears an old name', () => {
    localStorage.setItem('laptop-name', 'OLD');
    const s = setup().make();
    s.pairWith({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(s.laptopName()).toBe('Your laptop');
  });
});
