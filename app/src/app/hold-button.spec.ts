import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HoldButton } from './hold-button';

describe('HoldButton', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const mk = () => {
    const f = TestBed.createComponent(HoldButton);
    f.componentRef.setInput('label', 'Reset graphics driver');
    const done = vi.fn();
    f.componentInstance.confirmed.subscribe(done);
    f.detectChanges();
    return { f, done, btn: f.nativeElement.querySelector('button') as HTMLButtonElement };
  };

  it('fires only after the full hold', () => {
    const { done, btn } = mk();
    btn.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('releasing early cancels', () => {
    const { done, btn } = mk();
    btn.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(500);
    btn.dispatchEvent(new Event('pointerup'));
    vi.advanceTimersByTime(1000);
    expect(done).not.toHaveBeenCalled();
  });
  it('move cancels the hold; a finger that stays put still completes it', () => {
    const { done, btn } = mk();
    const ev = (t: string, x: number, y: number) => btn.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y }));
    ev('pointerdown', 100, 100);
    vi.advanceTimersByTime(400);
    ev('pointermove', 103, 104); // jitter under 10 px keeps holding
    vi.advanceTimersByTime(300);
    ev('pointermove', 100, 125); // a vertical swipe
    vi.advanceTimersByTime(2000);
    expect(done).not.toHaveBeenCalled();
    ev('pointerdown', 100, 100);
    ev('pointermove', 102, 103);
    vi.advanceTimersByTime(1001);
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('keyboard: holding Space works, releasing early cancels', () => {
    const { done, btn } = mk();
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    vi.advanceTimersByTime(300);
    btn.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
    vi.advanceTimersByTime(1000);
    expect(done).not.toHaveBeenCalled();
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    vi.advanceTimersByTime(1001);
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('destroying mid-hold emits nothing and does not vibrate', () => {
    const { f, done, btn } = mk();
    const vib = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vib, configurable: true });
    btn.dispatchEvent(new Event('pointerdown'));
    vib.mockClear();
    f.destroy();
    vi.advanceTimersByTime(2000);
    expect(done).not.toHaveBeenCalled();
    expect(vib).not.toHaveBeenCalled();
  });
});
