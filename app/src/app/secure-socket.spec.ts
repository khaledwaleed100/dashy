import { secureSocket } from './secure-socket';

class Raw {
  binaryType = ''; readyState = 0; bufferedAmount = 7; sent: Uint8Array[] = []; closed = false;
  onopen: (() => void) | null = null; onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((e?: unknown) => void) | null = null; onerror: (() => void) | null = null;
  send(d: Uint8Array) { this.sent.push(d); }
  close() { this.closed = true; }
}

describe('secureSocket', () => {
  const P = { url: 'ws://h:1', id: '0123456789ab', key: 'a'.repeat(64) };
  const open = () => {
    const raw = new Raw();
    const s = secureSocket(P, () => raw as unknown as WebSocket);
    const seen: string[] = [];
    s.onopen = () => seen.push('open');
    raw.readyState = 1; raw.onopen!();
    return { raw, s, seen };
  };

  it('starts with the key’s id and a handshake, and is not open until the laptop answers', () => {
    const { raw, s, seen } = open();
    expect(raw.binaryType).toBe('arraybuffer');
    expect([raw.sent[0][0], raw.sent[0][1]]).toEqual([2, 12]);
    expect(new TextDecoder().decode(raw.sent[0].subarray(2, 14))).toBe(P.id);
    expect(raw.sent[0].length).toBe(14 + 48);
    expect(seen).toEqual([]);
    expect(s.readyState).toBe(0);
    expect(() => s.send('x')).toThrow();
  });

  it('drops a laptop that does not have the key', () => {
    const { raw, seen } = open();
    raw.onmessage!({ data: new Uint8Array(48).buffer });
    expect(raw.closed).toBe(true);
    expect(seen).toEqual([]);
  });
});
