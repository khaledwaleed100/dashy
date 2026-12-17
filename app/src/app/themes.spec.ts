import { describe, it, expect, beforeEach } from 'vitest';
import { THEMES, applyTheme, loadTheme } from './themes';

describe('themes', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('style'); });

  it('defaults to mint; ignores unknown saved values', () => {
    expect(loadTheme()).toBe('mint');
    localStorage.setItem('theme', 'nope');
    expect(loadTheme()).toBe('mint');
  });
  it('applyTheme sets the colors and button shape, and remembers the choice', () => {
    applyTheme('violet');
    const st = document.documentElement.style;
    expect(st.getPropertyValue('--mint')).toBe('#c4b5fd');
    expect(st.getPropertyValue('--btn-radius')).toBe('16px');
    expect(document.documentElement.dataset['theme']).toBe('violet');
    expect(loadTheme()).toBe('violet');
  });

  it('all themes share the same button geometry, and each has its own button colour', () => {
    const vars = Object.values(THEMES).map((t) => t.vars);
    expect(new Set(vars.map((v) => v['--btn-radius'])).size).toBe(1);
    expect(vars.every((v) => !!v['--blue-edge'])).toBe(true); // the soft white edge is shared on purpose (glass look)
    for (const key of ['--blue-top', '--blue-bot', '--btn-glow']) {
      expect(vars.every((v) => !!v[key]), key + ' is defined everywhere').toBe(true);
      expect(new Set(vars.map((v) => v[key])).size, key + ' differs per theme').toBe(vars.length);
    }
  });
});
