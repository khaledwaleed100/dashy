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

  describe('through the relay', () => {
    const A = { ...P, away: { url: 'wss://relay.example', room: 'b'.repeat(64) } };
    const relayed = () => {
      const raw = new Raw();
      let asked: [string, string[] | undefined] = ['', undefined];
      const s = secureSocket(A, (url, protocols) => { asked = [url, protocols]; return raw as unknown as WebSocket; }, true);
      let closed: unknown = null;
      s.onclose = (e) => { closed = e; };
      raw.readyState = 1; raw.onopen!();
      return { raw, s, asked, closed: () => closed };
    };

    it('goes to the laptop’s room with a token made from the key, which is never the key', () => {
      const { asked } = relayed();
      expect(asked[0]).toBe(`wss://relay.example/away/${'b'.repeat(64)}`);
      // the same value the laptop works out (agent/src/away/tokens.ts)
      expect(asked[1]).toEqual(['rabtix', '82ec9c2b717885736524efa4ee7b3b5a661f0651ce68bc9b7a1735e69ed261b7']);
      expect(asked[1]![1]).not.toBe(A.key);
    });

    it('takes the relay’s own words as the end, with their code', () => {
      const { raw, closed } = relayed();
      raw.onmessage!({ data: '{"t":"bye","code":4004}' as unknown as ArrayBuffer });
      expect(closed()).toEqual({ code: 4004, reason: 'away' });
      expect(raw.closed).toBe(true);
    });
  });
});
