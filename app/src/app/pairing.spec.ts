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

describe('the relay saved with a pairing', () => {
  const key = 'a'.repeat(64), room = 'b'.repeat(64);
  const saved = (away: unknown, id = '0123456789ab') => parsePairing(JSON.stringify({ url: 'ws://1.2.3.4:8787', id, key, away }));
  it('is kept when it is a secure address and a room', () => {
    expect(saved({ url: 'wss://relay.example', room })!.away).toEqual({ url: 'wss://relay.example', room });
    expect(saved({ url: 'ws://127.0.0.1:9', room })!.away).toBeDefined();
  });
  it('is dropped otherwise, and never comes with the QR code', () => {
    for (const bad of [{ url: 'ws://relay.example', room }, { url: 'wss://relay.example/x?y', room }, { url: 'wss://u@relay.example', room }, { url: 'wss://relay.example', room: 'zz' }, 'x', null])
      expect(saved(bad)!.away).toBeUndefined();
    expect(saved({ url: 'wss://relay.example', room }, 'pair')!.away).toBeUndefined();
    expect(parsePairing(JSON.stringify({ v: 2, url: 'ws://1.2.3.4:8787', secret: key, away: { url: 'wss://relay.example', room } }))!.away).toBeUndefined();
  });
});
