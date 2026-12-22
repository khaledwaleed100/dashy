import { describe, it, expect } from 'vitest';
import { createBatcher } from './move-batcher';

function setup(speed = 1) {
  const sent: Array<[number, number]> = [];
  let fn: (() => void) | null = null;
  let scheduled = 0;
  let cancelled = 0;
  const b = createBatcher({
    send: (dx, dy) => sent.push([dx, dy]),
    speed: () => speed,
    schedule: (f) => { fn = f; scheduled++; return 'h'; },
    cancel: () => { fn = null; cancelled++; },
  });
  const fire = () => { const f = fn; fn = null; f?.(); };
  const sum = () => sent.reduce((a, s) => [a[0] + s[0], a[1] + s[1]], [0, 0]);
  return { b, sent, fire, sum, stats: () => ({ scheduled, cancelled }), pending: () => fn !== null };
}

describe('move batcher', () => {
  it('sums 100 x add(0.4, 0) to exactly 40 (remainder carried, none lost)', () => {
    const t = setup();
    for (let i = 0; i < 100; i++) { t.b.add(0.4, 0); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([40, 0]);
    for (const [x, y] of t.sent) { expect(Number.isInteger(x)).toBe(true); expect(Number.isInteger(y)).toBe(true); }
  });
  it('carries remainders on both axes and for negative movement', () => {
    const t = setup();
    for (let i = 0; i < 50; i++) { t.b.add(-0.4, 0.2); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([-20, 10]);
  });
  it('sends at most one batch per interval', () => {
    const t = setup();
    for (let i = 0; i < 30; i++) t.b.add(1, 1);
    expect(t.sent.length).toBe(0);
    expect(t.stats().scheduled).toBe(1);
    t.fire();
    expect(t.sent).toEqual([[30, 30]]);
  });
  it('a speed of 2 doubles the total', () => {
    const t = setup(2);
    for (let i = 0; i < 100; i++) { t.b.add(0.4, 0); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([80, 0]);
  });
  it('speed is read at every add, so a slider change applies immediately', () => {
    let s = 1;
    const sent: number[] = [];
    const b = createBatcher({ send: (dx) => sent.push(dx), speed: () => s, schedule: () => 1, cancel: () => {} });
    b.add(2, 0); s = 3; b.add(2, 0); b.flush();
    expect(sent).toEqual([8]);
  });
  it('acceleration: an input event that moves more than 4 px gains up to x2, so a fast flick travels farther than the same distance slowly', () => {
    const slow = setup(); const fast = setup();
    for (let i = 0; i < 40; i++) slow.b.add(1, 0); // 40 px in 1 px steps
    fast.b.add(40, 0); // 40 px in one step
    slow.b.flush(); fast.b.flush();
    expect(slow.sum()[0]).toBe(40);
    expect(fast.sum()[0]).toBeGreaterThan(slow.sum()[0]);
    expect(fast.sum()[0]).toBeLessThanOrEqual(80);
  });
  it('flush() sends immediately and cancels the timer', () => {
    const t = setup();
    t.b.add(3, 4);
    expect(t.pending()).toBe(true);
    t.b.flush();
    expect(t.sent).toEqual([[3, 4]]);
    expect(t.pending()).toBe(false);
  });
  it('stop() cancels the timer and sends nothing more, even after more adds were pending', () => {
    const t = setup();
    t.b.add(5, 5);
    t.b.stop();
    t.fire();
    t.b.flush();
    expect(t.sent).toEqual([]);
    expect(t.pending()).toBe(false);
  });
  it('never sends 0,0', () => {
    const t = setup();
    t.b.add(0.3, 0.3); t.fire(); t.b.flush();
    t.b.add(0, 0); t.fire(); t.b.flush();
    t.b.flush();
    expect(t.sent).toEqual([]);
    for (let i = 0; i < 20; i++) { t.b.add(0.1, 0); t.fire(); }
    for (const s of t.sent) expect(s).not.toEqual([0, 0]);
  });
  it('ignores NaN and Infinity', () => {
    const t = setup();
    t.b.add(NaN, 1); t.b.add(Infinity, 0); t.b.flush();
    expect(t.sent).toEqual([]);
  });
});
