import { CLIP_SEEN_KEY, readClipSeen, unseenClips, writeClipSeen } from './home-util';

describe('unseenClips', () => {
  it('counts only laptop clips newer than the last seen', () => {
    const clips = [{ at: 500, from: 'laptop' as const }, { at: 400, from: 'phone' as const }, { at: 300, from: 'laptop' as const }];
    expect(unseenClips(clips, 300)).toBe(1);
  });
  it('counts nothing when all are seen', () => {
    expect(unseenClips([{ at: 500, from: 'laptop' }, { at: 200, from: 'laptop' }], 500)).toBe(0);
    expect(unseenClips([], 0)).toBe(0);
  });
});

describe('clip seen storage', () => {
  beforeEach(() => localStorage.clear());
  it('writes the newest at, and does nothing for an empty list', () => {
    writeClipSeen([]);
    expect(localStorage.getItem(CLIP_SEEN_KEY)).toBeNull();
    writeClipSeen([{ at: 5 }, { at: 9 }, { at: 7 }]);
    expect(localStorage.getItem(CLIP_SEEN_KEY)).toBe('9');
  });
  it('baselines a missing key to the newest clip, or now when there are none', () => {
    expect(readClipSeen([{ at: 5 }, { at: 9 }])).toBe(9);
    expect(localStorage.getItem(CLIP_SEEN_KEY)).toBe('9');
    localStorage.clear();
    const before = Date.now();
    expect(readClipSeen([])).toBeGreaterThanOrEqual(before);
    expect(localStorage.getItem(CLIP_SEEN_KEY)).not.toBeNull();
  });
  it('returns the stored value when present', () => {
    localStorage.setItem(CLIP_SEEN_KEY, '42');
    expect(readClipSeen([{ at: 99 }])).toBe(42);
  });
});
