import { describeUntil } from './power-util';

describe('describeUntil', () => {
  const now = new Date(2026, 11, 22, 14, 0);
  it('is empty when off', () => expect(describeUntil({ keepAwake: false, until: null }, now)).toBe(''));
  it('says until you turn it off', () =>
    expect(describeUntil({ keepAwake: true, until: null }, now)).toBe('Keeping your laptop awake until you turn it off.'));
  it('gives a time today', () => {
    const s = describeUntil({ keepAwake: true, until: new Date(2026, 11, 22, 15, 40).getTime() }, now);
    expect(s).toMatch(/^Keeping your laptop awake until 3:40\spm\.$/);
    expect(s).not.toContain('tomorrow');
  });
  it('says tomorrow on the next day', () => {
    const s = describeUntil({ keepAwake: true, until: new Date(2026, 11, 23, 1, 5).getTime() }, new Date(2026, 11, 22, 23, 30));
    expect(s).toMatch(/^Keeping your laptop awake until tomorrow 1:05\sam\.$/);
  });
});
