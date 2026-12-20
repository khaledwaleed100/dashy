import { describe, it, expect, beforeEach } from 'vitest';
import { DARK, THEMES, applyPhotoTheme, applyTheme, loadTheme } from './themes';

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

  it('applyPhotoTheme uses light text over the photo, accents from the photo, and keeps the saved theme', () => {
    applyTheme('sand');
    applyPhotoTheme({ mint: '#ffb070', sky: '#88aaff' }, 'sand');
    const st = document.documentElement.style;
    expect(st.getPropertyValue('--text')).toBe(DARK['--text']);
    // the photo glass from the approved mockup (option C): brighter and more see-through than plain dark glass
    expect(st.getPropertyValue('--glass')).toBe('rgba(255, 255, 255, .14)');
    expect(st.getPropertyValue('--glass-strong')).toBe('rgba(255, 255, 255, .24)');
    expect(st.getPropertyValue('--glass-border')).toBe('rgba(255, 255, 255, .32)');
    expect(st.getPropertyValue('--glass-hi')).toBe('rgba(255, 255, 255, .3)');
    expect(st.getPropertyValue('--dim')).toBe('#e4ecf5');
    expect(st.getPropertyValue('--track')).toBe('rgba(255, 255, 255, .22)');
    expect(st.getPropertyValue('--tabbar')).toBe('rgba(20, 24, 40, .35)');
    expect(document.documentElement.classList.contains('photo')).toBe(true);
    expect(st.getPropertyValue('color-scheme')).toBe('dark');
    expect(st.getPropertyValue('--mint')).toBe('#ffb070');
    expect(st.getPropertyValue('--sky-glow')).toBe('#88aaff66');
    expect(document.documentElement.dataset['theme']).toBe('photo');
    expect(loadTheme()).toBe('sand');
    applyTheme('mint');
    expect(document.documentElement.classList.contains('photo')).toBe(false);
    expect(st.getPropertyValue('--glass')).toBe(DARK['--glass']);
  });
  it('applyPhotoTheme without photo colours takes the accents of the chosen theme', () => {
    applyPhotoTheme(null, 'violet');
    expect(document.documentElement.style.getPropertyValue('--mint')).toBe(THEMES.violet.vars['--mint']);
    expect(document.documentElement.style.getPropertyValue('--sky')).toBe(THEMES.violet.vars['--sky']);
  });
});
