import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { backAction, installBackButton } from './back';
import { SECTIONS } from './sections';
import { Sheets } from './sheet';

describe('backAction', () => {
  it('closes an open sheet before anything else', () => {
    const all = { sheet: true, keyboard: true, fullScreen: true };
    expect(backAction('/home', all)).toBe('close-sheet');
    expect(backAction('/stats', all)).toBe('close-sheet');
  });
  it('then the keyboard, then full screen, then adding to Quick actions', () => {
    expect(backAction('/apps?add=1', { keyboard: true, fullScreen: true })).toBe('close-keyboard');
    expect(backAction('/apps?add=1', { fullScreen: true })).toBe('leave-full-screen');
    expect(backAction('/apps?add=1')).toBe('leave-add');
    expect(backAction('/apps')).toBe('home');
  });
  it('exits from Home', () => expect(backAction('/home')).toBe('exit'));
  it('exits from the pair screen', () => expect(backAction('/pair')).toBe('exit'));
  it('goes back from the re-pair screen (/pair?again=1) to Settings', () => {
    expect(backAction('/pair?again=1')).toBe('settings');
    expect(backAction('/pair?again=1&x=2')).toBe('settings');
    expect(backAction('/pair?x=1')).toBe('exit');
  });
  it('ignores a query string when deciding', () => expect(backAction('/home?x=1')).toBe('exit'));
  for (const path of [...Object.values(SECTIONS).map((s) => s.path), '/history']) {
    it(`goes Home from ${path}`, () => expect(backAction(path)).toBe('home'));
  }
});

describe('installBackButton', () => {
  function fake(url: string) {
    let handler: () => void = () => {};
    const app = { addListener: vi.fn((_: string, h: () => void) => { handler = h; return Promise.resolve({ remove: () => {} }); }), exitApp: vi.fn() };
    const sheets = new Sheets();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockReturnValue(url);
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const keyboard = { open: signal(false), close: vi.fn() };
    const go = { leaving: signal(false), start: vi.fn(async () => {}) };
    installBackButton(router, sheets, keyboard as never, go as never, app as never);
    return { app, sheets, nav, keyboard, go, press: () => handler() };
  }

  it('closes the top sheet and neither exits nor goes Home', () => {
    const f = fake('/home');
    const close = vi.fn();
    f.sheets.register(close);
    f.press();
    expect(close).toHaveBeenCalled();
    expect(f.app.exitApp).not.toHaveBeenCalled();
    expect(f.go.start).not.toHaveBeenCalled();
  });
  it('closes the keyboard first', () => {
    const f = fake('/tasks');
    f.keyboard.open.set(true);
    f.press();
    expect(f.keyboard.close).toHaveBeenCalled();
    expect(f.go.start).not.toHaveBeenCalled();
  });
  it('exits on Home with nothing open', () => {
    const f = fake('/home');
    f.press();
    expect(f.app.exitApp).toHaveBeenCalled();
  });
  it('goes Home elsewhere, and does nothing more while that is moving', () => {
    const f = fake('/stats');
    f.press();
    expect(f.go.start).toHaveBeenCalledOnce();
    expect(f.app.exitApp).not.toHaveBeenCalled();
    f.go.leaving.set(true);
    f.press();
    expect(f.go.start).toHaveBeenCalledOnce();
    expect(f.app.exitApp).not.toHaveBeenCalled();
  });
  it('leaves add mode by dropping `add`, without a new step in the history', () => {
    const f = fake('/apps?add=1');
    f.press();
    expect(String(f.nav.mock.calls[0][0])).toBe('/apps');
    expect(f.nav.mock.calls[0][1]).toEqual({ replaceUrl: true });
  });
  it('returns from re-pairing to Settings', () => {
    const f = fake('/pair?again=1');
    f.press();
    expect(f.nav).toHaveBeenCalledWith('/settings');
  });
});
