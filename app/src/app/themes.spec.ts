import { describe, it, expect, beforeEach } from 'vitest';
import { applyTheme, loadTheme } from './themes';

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
    expect(st.getPropertyValue('--mint')).toBe('#b388ff');
    expect(st.getPropertyValue('--btn-radius')).toBe('999px');
    expect(document.documentElement.dataset['theme']).toBe('violet');
    expect(loadTheme()).toBe('violet');
  });
});
