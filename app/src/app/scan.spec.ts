import { describe, it, expect } from 'vitest';
import { scanPairing } from './scan';

describe('scanPairing', () => {
  it('returns null on the web (no native platform)', async () => {
    expect(await scanPairing()).toBeNull();
  });
});
