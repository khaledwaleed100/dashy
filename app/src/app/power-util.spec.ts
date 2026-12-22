import { describeUntil, lengthFor } from './power-util';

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

describe('lengthFor', () => {
  const now = 1_000_000;
  const at = (min: number) => now + min * 60000;
  it('null is until turned off', () => expect(lengthFor(null, now, 60)).toBe(0));
  it('up to 65 minutes is 1 hour', () => { expect(lengthFor(at(59), now, 0)).toBe(60); expect(lengthFor(at(65), now, 0)).toBe(60); expect(lengthFor(at(1), now, 120)).toBe(60); });
  it('over 65 up to 125 minutes is 2 hours', () => { expect(lengthFor(at(65.1), now, 0)).toBe(120); expect(lengthFor(at(125), now, 0)).toBe(120); });
  it('beyond that keeps the current choice', () => { expect(lengthFor(at(125.1), now, 60)).toBe(60); expect(lengthFor(at(300), now, 0)).toBe(0); });
});
