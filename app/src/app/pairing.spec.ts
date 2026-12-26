import { isOldCode, parsePairing } from './pairing';

const K = 'a'.repeat(64);

describe('parsePairing', () => {
  it('reads the QR code', () =>
    expect(parsePairing(`{"v":2,"url":"ws://192.168.1.2:8787","secret":"${K}"}`)).toEqual({ url: 'ws://192.168.1.2:8787', id: 'pair', key: K }));
  it('reads a saved pairing', () =>
    expect(parsePairing(`{"url":"ws://x:1","id":"0123456789ab","key":"${K}"}`)).toEqual({ url: 'ws://x:1', id: '0123456789ab', key: K }));
  it('rejects anything else', () => {
    for (const bad of [`{"v":2,"url":"http://x","secret":"${K}"}`, '{"v":2,"url":"ws://x:1","secret":"short"}', `{"url":"ws://x:1","id":"local","key":"${K}"}`,
      `{"url":"ws://x:1","key":"${K}"}`, 'nonsense', 'null']) expect(parsePairing(bad)).toBeNull();
  });
  it('knows a code from before encryption', () => {
    expect(isOldCode('{"url":"ws://x:1","token":"abc"}')).toBe(true);
    expect(parsePairing('{"url":"ws://x:1","token":"abc"}')).toBeNull();
    for (const no of [`{"v":2,"url":"ws://x:1","secret":"${K}"}`, '{"url":"ws://x:1","token":""}', 'nonsense']) expect(isOldCode(no)).toBe(false);
  });
});
