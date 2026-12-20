import { unseenClips } from './home-util';

describe('unseenClips', () => {
  it('counts only laptop clips newer than the last seen', () => {
    const clips = [{ id: 5, from: 'laptop' as const }, { id: 4, from: 'phone' as const }, { id: 3, from: 'laptop' as const }];
    expect(unseenClips(clips, 3)).toBe(1);
  });
  it('counts nothing when all are seen', () => {
    expect(unseenClips([{ id: 5, from: 'laptop' }, { id: 2, from: 'laptop' }], 5)).toBe(0);
    expect(unseenClips([], 0)).toBe(0);
  });
});
