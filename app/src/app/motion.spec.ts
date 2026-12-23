import { reducedMotion } from './motion';

describe('motion', () => {
  it('detects reduced motion', () => {
    expect(reducedMotion(() => ({ matches: true }) as MediaQueryList)).toBe(true);
    expect(reducedMotion(() => ({ matches: false }) as MediaQueryList)).toBe(false);
  });
});
