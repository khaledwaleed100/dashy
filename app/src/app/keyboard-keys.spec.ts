import { chunkText, createSticky } from './keyboard-keys';

describe('createSticky', () => {
  it('arms a modifier for exactly one key', () => {
    const s = createSticky();
    s.tap('ctrl');
    expect(s.state.ctrl).toBe(true);
    expect(s.consume()).toEqual(['ctrl']);
    expect(s.consume()).toEqual([]);
    expect(s.state.ctrl).toBe(false);
  });

  it('arms several at once and returns them in a fixed order', () => {
    const s = createSticky();
    s.tap('shift');
    s.tap('ctrl');
    expect(s.consume()).toEqual(['ctrl', 'shift']);
    expect(s.consume()).toEqual([]);
  });

  it('tapping twice disarms', () => {
    const s = createSticky();
    s.tap('alt');
    s.tap('alt');
    expect(s.state.alt).toBe(false);
    expect(s.consume()).toEqual([]);
  });

  it('clear() disarms everything', () => {
    const s = createSticky();
    s.tap('ctrl'); s.tap('win'); s.tap('alt'); s.tap('shift');
    s.clear();
    expect(s.state).toEqual({ ctrl: false, alt: false, shift: false, win: false });
    expect(s.consume()).toEqual([]);
  });

  it('ignores an unknown modifier', () => {
    const s = createSticky();
    s.tap('hyper' as never);
    expect(s.consume()).toEqual([]);
  });
});

describe('chunkText', () => {
  it('leaves short text whole, Arabic and newlines intact', () => {
    expect(chunkText('مرحبا\nhi')).toEqual(['مرحبا\nhi']);
    expect(chunkText('')).toEqual([]);
  });

  it('splits at 500 UTF-16 units and never inside a surrogate pair', () => {
    const t = 'a'.repeat(499) + '😀' + 'b'.repeat(10);
    const parts = chunkText(t, 500);
    expect(parts.join('')).toBe(t);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
    expect(parts[0]).toBe('a'.repeat(499));
    expect(parts[1].startsWith('😀')).toBe(true);
  });

  it('keeps an exact 500-unit text in one piece', () => {
    expect(chunkText('x'.repeat(500)).length).toBe(1);
    expect(chunkText('x'.repeat(501)).length).toBe(2);
  });
});
