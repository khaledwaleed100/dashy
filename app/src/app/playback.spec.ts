import { describe, it, expect } from 'vitest';
import { activeLine, fmtTime, positionAt } from './playback';

const t = (o: object) => ({ key: 'k', title: 't', artist: 'a', album: 'b', playing: true, position: 10, duration: 100, at: 1000, ...o });

describe('positionAt', () => {
  it('advances while playing, using the time since the update arrived', () => expect(positionAt(t({}), 3000)).toBe(12));
  it('stands still while paused', () => expect(positionAt(t({ playing: false }), 9000)).toBe(10));
  it('never passes the end of the song', () => expect(positionAt(t({ position: 99 }), 9000)).toBe(100));
});

describe('activeLine', () => {
  const lines = [{ t: 5, text: 'a' }, { t: 10, text: 'b' }, { t: 20, text: 'c' }];
  it('before the first line there is none', () => expect(activeLine(lines, 2)).toBe(-1));
  it('picks the latest line already started', () => { expect(activeLine(lines, 10)).toBe(1); expect(activeLine(lines, 19.9)).toBe(1); expect(activeLine(lines, 99)).toBe(2); });
  it('empty list', () => expect(activeLine([], 5)).toBe(-1));
});

describe('fmtTime', () => {
  it('m:ss', () => { expect(fmtTime(0)).toBe('0:00'); expect(fmtTime(65.9)).toBe('1:05'); expect(fmtTime(NaN)).toBe('0:00'); });
});

import { vivid } from './playback';
describe('vivid', () => {
  it('turns an average cover color into a bright accent with the same hue', () => {
    expect(vivid(255, 0, 0)).toBe('hsl(0, 80%, 60%)');
    expect(vivid(0, 0, 255)).toBe('hsl(240, 80%, 60%)');
    expect(vivid(90, 90, 90)).toBe('hsl(0, 80%, 60%)'); // grey has no hue; falls back to 0
  });
});

describe('vivid on a light page', () => {
  it('uses a darker lightness so the cover colour stays readable as text', () => {
    expect(vivid(255, 0, 0, true)).toBe('hsl(0, 75%, 38%)');
    expect(vivid(0, 0, 255, true)).toBe('hsl(240, 75%, 38%)');
  });
});
