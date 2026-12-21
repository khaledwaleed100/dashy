import { describe, it, expect, vi, afterEach } from 'vitest';
import { installRipple } from './ripple';

describe('installRipple', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  it('adds a ripple to a pressed button and removes it afterwards', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<button class="btn"><span>Go</span></button>';
    installRipple(document);
    const inner = document.querySelector('span')!;
    inner.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(document.querySelectorAll('.btn .ripple').length).toBe(1);
    vi.advanceTimersByTime(900);
    expect(document.querySelectorAll('.ripple').length).toBe(0);
  });
  it('ignores disabled buttons and non-buttons', () => {
    document.body.innerHTML = '<button class="btn" disabled>x</button><div>y</div>';
    installRipple(document);
    document.querySelector('button')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.querySelector('div')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(document.querySelectorAll('.ripple').length).toBe(0);
  });

  it('adds one ripple per press even when installed twice', () => {
    document.body.innerHTML = '<button class="btn"><span>Go</span></button>';
    installRipple(document);
    installRipple(document);
    document.querySelector('span')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(document.querySelectorAll('.btn .ripple').length).toBe(1);
  });

  it('ripples on the dock links too', () => {
    document.body.innerHTML = '<nav class="dock"><a href="#/home"><span>Home</span></a></nav>';
    installRipple(document);
    document.querySelector('span')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(document.querySelectorAll('.dock a .ripple').length).toBe(1);
  });
});
