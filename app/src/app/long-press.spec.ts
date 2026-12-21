import type { Mock } from 'vitest';
import { longPress } from './long-press';

const ev = (type: string, x = 0, y = 0) => new PointerEvent(type, { bubbles: true, clientX: x, clientY: y });

describe('longPress', () => {
  let el: HTMLElement, hold: Mock<() => void>, tap: Mock<() => void>, off: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('div');
    hold = vi.fn<() => void>(); tap = vi.fn<() => void>();
    off = longPress(el, hold, tap);
  });
  afterEach(() => vi.useRealTimers());

  it('a hold of 500 ms calls onLongPress and not onTap; a quick press calls onTap; a move of more than 10 px cancels both', () => {
    el.dispatchEvent(ev('pointerdown', 5, 5));
    vi.advanceTimersByTime(499);
    expect(hold).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(hold).toHaveBeenCalledTimes(1);
    el.dispatchEvent(ev('pointerup', 5, 5));
    expect(tap).not.toHaveBeenCalled();

    el.dispatchEvent(ev('pointerdown', 5, 5));
    vi.advanceTimersByTime(100);
    el.dispatchEvent(ev('pointerup', 5, 5));
    expect(tap).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(hold).toHaveBeenCalledTimes(1);

    el.dispatchEvent(ev('pointerdown', 5, 5));
    el.dispatchEvent(ev('pointermove', 5, 17));
    vi.advanceTimersByTime(1000);
    el.dispatchEvent(ev('pointerup', 5, 17));
    expect(hold).toHaveBeenCalledTimes(1);
    expect(tap).toHaveBeenCalledTimes(1);

    el.dispatchEvent(ev('pointerdown', 5, 5));
    el.dispatchEvent(ev('pointermove', 8, 8)); // small wobble is fine
    el.dispatchEvent(ev('pointerup', 8, 8));
    expect(tap).toHaveBeenCalledTimes(2);
  });

  it('pointercancel cancels, and the cleanup removes the listeners', () => {
    el.dispatchEvent(ev('pointerdown'));
    el.dispatchEvent(ev('pointercancel'));
    vi.advanceTimersByTime(1000);
    expect(hold).not.toHaveBeenCalled();
    off();
    el.dispatchEvent(ev('pointerdown'));
    el.dispatchEvent(ev('pointerup'));
    expect(tap).not.toHaveBeenCalled();
  });
});
