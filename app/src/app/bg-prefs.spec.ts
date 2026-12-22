import { BG_DEFAULT, loadBg, saveBg } from './bg-prefs';

describe('bg-prefs', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to theme background, blur 24, darken 30, photo colours on', () => {
    expect(BG_DEFAULT).toEqual({ photo: false, blur: 24, darken: 30, photoAccents: true });
    expect(loadBg()).toEqual(BG_DEFAULT);
  });

  it('saves and loads a choice', () => {
    saveBg({ photo: true, blur: 12, darken: 45, photoAccents: false });
    expect(loadBg()).toEqual({ photo: true, blur: 12, darken: 45, photoAccents: false });
  });

  it('clamps blur to 0–40 and darken to 0–60', () => {
    localStorage.setItem('bg-v1', JSON.stringify({ photo: true, blur: 99, darken: -5, photoAccents: true }));
    expect(loadBg()).toEqual({ photo: true, blur: 40, darken: 0, photoAccents: true });
    localStorage.setItem('bg-v1', JSON.stringify({ photo: false, blur: -2, darken: 80, photoAccents: true }));
    expect(loadBg()).toMatchObject({ blur: 0, darken: 60 });
  });

  it('falls back to defaults on garbage', () => {
    localStorage.setItem('bg-v1', 'x');
    expect(loadBg()).toEqual(BG_DEFAULT);
    localStorage.setItem('bg-v1', JSON.stringify({ photo: 'yes', blur: 'a', darken: null }));
    expect(loadBg()).toEqual(BG_DEFAULT);
    localStorage.setItem('bg-v1', 'null');
    expect(loadBg()).toEqual(BG_DEFAULT);
  });
});
