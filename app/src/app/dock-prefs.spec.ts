import { describe, it, expect, beforeEach } from 'vitest';
import { DOCK_DEFAULT, loadDock, saveDock } from './dock-prefs';
import type { SectionId } from './sections';

describe('dock prefs', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to media, youtube, clipboard, controls', () => {
    expect(loadDock()).toEqual(['media', 'youtube', 'clipboard', 'controls']);
    expect(DOCK_DEFAULT).toEqual(['media', 'youtube', 'clipboard', 'controls']);
  });
  it('keeps a valid saved choice', () => {
    const ids: SectionId[] = ['stats', 'media', 'clipboard', 'controls'];
    expect(saveDock(ids)).toBe(true);
    expect(loadDock()).toEqual(ids);
  });
  it('rejects duplicates, unknown ids, settings and wrong lengths', () => {
    const bad: unknown[] = [
      ['media', 'media', 'clipboard', 'controls'],
      ['media', 'youtube', 'clipboard', 'nope'],
      ['media', 'youtube', 'clipboard', 'settings'],
      ['media', 'youtube', 'clipboard'],
      ['media', 'youtube', 'clipboard', 'controls', 'stats'],
    ];
    for (const b of bad) {
      localStorage.setItem('dock-v1', JSON.stringify(b));
      expect(loadDock()).toEqual(DOCK_DEFAULT);
      localStorage.clear();
      expect(saveDock(b as SectionId[])).toBe(false);
      expect(localStorage.getItem('dock-v1')).toBeNull();
    }
    localStorage.setItem('dock-v1', 'not json');
    expect(loadDock()).toEqual(DOCK_DEFAULT);
  });
});
