import { describe, it, expect, beforeEach } from 'vitest';
import { THEMES, applyTheme, loadTheme } from './themes';

describe('themes', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('style'); });

  it('defaults to sand; ignores unknown saved values; an old v1 choice is not reused', () => {
    expect(loadTheme()).toBe('sand');
    localStorage.setItem('theme-v2', 'nope');
    expect(loadTheme()).toBe('sand');
    localStorage.clear(); localStorage.setItem('theme', 'mint'); // the previous default, saved automatically by an older version
    expect(loadTheme()).toBe('sand');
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

  it('every theme sets exactly the same variables, so switching never leaves stale values behind', () => {
    const keys = Object.values(THEMES).map((t) => Object.keys(t.vars).sort().join());
    expect(new Set(keys).size).toBe(1);
  });
  it('sand is the light theme: dark text on a light page', () => {
    const v = THEMES.sand.vars;
    expect(v['color-scheme']).toBe('light');
    expect(v['--text']).toBe('#2a211a');
    expect(v['--ink']).toBe('#e8ddd0');
  });
});
