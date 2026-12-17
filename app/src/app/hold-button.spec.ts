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
});
