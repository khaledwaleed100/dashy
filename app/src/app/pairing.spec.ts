import { describe, it, expect } from 'vitest';
import { parsePairing } from './pairing';

describe('parsePairing', () => {
  it('accepts valid payload', () =>
    expect(parsePairing('{"url":"ws://192.168.1.2:8787","token":"abc"}')).toEqual({ url: 'ws://192.168.1.2:8787', token: 'abc' }));
  it('rejects http url', () => expect(parsePairing('{"url":"http://x","token":"abc"}')).toBeNull());
  it('rejects empty token', () => expect(parsePairing('{"url":"ws://x:1","token":""}')).toBeNull());
  it('rejects non-json', () => expect(parsePairing('not json')).toBeNull());
});
