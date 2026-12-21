import { backAction, installBackButton } from './back';
import { Sheets } from './sheet';

describe('backAction', () => {
  it('closes an open sheet before anything else', () => {
    expect(backAction('/home', true)).toBe('close-sheet');
    expect(backAction('/stats', true)).toBe('close-sheet');
  });
  it('exits from Home', () => expect(backAction('/home', false)).toBe('exit'));
  it('exits from the pair screen', () => expect(backAction('/pair', false)).toBe('exit'));
  it('goes back from the re-pair screen (/pair?again=1) to Settings', () => {
    expect(backAction('/pair?again=1', false)).toBe('back');
    expect(backAction('/pair?again=1&x=2', false)).toBe('back');
    expect(backAction('/pair?x=1', false)).toBe('exit');
  });
  it('ignores a query string when deciding', () => expect(backAction('/home?x=1', false)).toBe('exit'));
  it('goes back one page elsewhere', () => expect(backAction('/youtube', false)).toBe('back'));
});

describe('installBackButton', () => {
  function fake(url: string) {
    let handler: () => void = () => {};
    const app = { addListener: vi.fn((_: string, h: () => void) => { handler = h; return Promise.resolve({ remove: () => {} }); }), exitApp: vi.fn() };
    const sheets = new Sheets();
    installBackButton({ url } as never, sheets, app as never);
    return { app, sheets, press: () => handler() };
  }

  it('closes the top sheet and neither exits nor goes back', () => {
    const f = fake('/home');
    const close = vi.fn();
    f.sheets.register(close);
    f.press();
    expect(close).toHaveBeenCalled();
    expect(f.app.exitApp).not.toHaveBeenCalled();
  });
  it('exits on Home with nothing open', () => {
    const f = fake('/home');
    f.press();
    expect(f.app.exitApp).toHaveBeenCalled();
  });
  it('goes back one page elsewhere', () => {
    const f = fake('/stats');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    f.press();
    expect(back).toHaveBeenCalled();
    expect(f.app.exitApp).not.toHaveBeenCalled();
    back.mockRestore();
  });
});
