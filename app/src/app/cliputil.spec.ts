import { describe, it, expect } from 'vitest';
import { fitWithin, timeAgo } from './cliputil';

describe('fitWithin', () => {
  it('shrinks the long side to the limit, keeping the shape', () => expect(fitWithin(4000, 3000, 2000)).toEqual({ w: 2000, h: 1500 }));
  it('portrait too', () => expect(fitWithin(1500, 3000, 2000)).toEqual({ w: 1000, h: 2000 }));
  it('never enlarges a small picture', () => expect(fitWithin(300, 200, 2000)).toEqual({ w: 300, h: 200 }));
  it('never returns a zero side', () => expect(fitWithin(5000, 1, 2000)).toEqual({ w: 2000, h: 1 }));
});

describe('timeAgo', () => {
  const now = 1_000_000_000;
  it('just now / minutes / hours / days', () => {
    expect(timeAgo(now - 20_000, now)).toBe('just now');
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(timeAgo(now - 2 * 86_400_000, now)).toBe('2 days ago');
  });
  it('a clock that is slightly ahead still says just now', () => expect(timeAgo(now + 5000, now)).toBe('just now'));
});
