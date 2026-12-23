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
    for (let i = 0; i < 100; i++) { t.b.add(0.4, 0, i * 16); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([40, 0]);
    for (const [x, y] of t.sent) { expect(Number.isInteger(x)).toBe(true); expect(Number.isInteger(y)).toBe(true); }
  });
  it('carries remainders on both axes and for negative movement', () => {
    const t = setup();
    for (let i = 0; i < 50; i++) { t.b.add(-0.4, 0.2, i * 16); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([-20, 10]);
  });
  it('sends the first movement at once, in the same call', () => {
    const t = setup();
    t.b.add(3, 4, 0);
    expect(t.sent).toEqual([[3, 4]]);
  });
  it('sends later movement at most once per animation frame', () => {
    const t = setup();
    for (let i = 0; i < 30; i++) t.b.add(1, 1, i * 200);
    expect(t.sent).toEqual([[1, 1]]);
    expect(t.stats().scheduled).toBe(1);
    t.fire();
    expect(t.sent).toEqual([[1, 1], [29, 29]]);
    t.fire(); // a frame with nothing new ends the pacing, so the next movement goes at once again
    expect(t.pending()).toBe(false);
    t.b.add(2, 0, 10000);
    expect(t.sent.length).toBe(3);
  });
  it('the same path in fewer, coalesced events covers the same distance', () => {
    const fine = setup(), coarse = setup();
    for (let i = 1; i <= 40; i++) fine.b.add(0.5, 0, i * 8);
    for (let i = 1; i <= 10; i++) coarse.b.add(2, 0, i * 32);
    fine.b.flush(); coarse.b.flush();
    expect(fine.sum()).toEqual([20, 0]);
    expect(coarse.sum()).toEqual([20, 0]);
  });
  it('a speed of 2 doubles the total', () => {
    const t = setup(2);
    for (let i = 0; i < 100; i++) { t.b.add(0.4, 0, i * 16); t.fire(); }
    t.b.flush();
    expect(t.sum()).toEqual([80, 0]);
  });
  it('speed is read at every add, so a slider change applies immediately', () => {
    let s = 1;
    const sent: number[] = [];
    const b = createBatcher({ send: (dx) => sent.push(dx), speed: () => s, schedule: () => 1, cancel: () => {} });
    b.add(2, 0, 0); s = 3; b.add(2, 0, 16); b.flush();
    expect(sent).toEqual([2, 6]);
  });
  it('acceleration: finger speed above 0.24 px/ms gains up to x2 (at 1.7 px/ms), so a fast flick travels farther than the same distance moved slowly', () => {
    const slow = setup(); const fast = setup();
    for (let i = 0; i < 40; i++) slow.b.add(1, 0, i * 16); // 40 px at 0.06 px/ms
    for (let i = 0; i < 5; i++) fast.b.add(8, 0, i * 4); // 40 px at 2 px/ms
    slow.b.flush(); fast.b.flush();
    expect(slow.sum()[0]).toBe(40);
    expect(fast.sum()[0]).toBeGreaterThan(slow.sum()[0]);
    expect(fast.sum()[0]).toBeLessThanOrEqual(80);
  });
  it('acceleration does not depend on the screen refresh rate: the same path at 60 Hz and 120 Hz gives about the same total', () => {
    const total = (hz: number) => {
      const t = setup();
      const dt = 1000 / hz;
      for (let i = 0; i < Math.round(400 / dt); i++) t.b.add(dt * 1.0, 0, i * dt); // 1 px/ms for 400 ms
      t.b.flush();
      return t.sum()[0];
    };
    const a = total(60), b = total(120);
    expect(a).toBeGreaterThan(400 * 1.4); // accelerated
    expect(Math.abs(a - b) / a).toBeLessThan(0.05);
  });
  it('a long pause starts a new stroke: its first event has no velocity and gets no gain', () => {
    const t = setup();
    t.b.add(1, 0, 0); t.b.add(50, 0, 1000); t.b.flush();
    expect(t.sum()[0]).toBe(51);
  });
  it('a NaN, zero or negative speed falls back to 1 and never poisons the accumulator', () => {
    for (const bad of [NaN, 0, -2, Infinity]) {
      const sent: number[] = [];
      const b = createBatcher({ send: (dx) => sent.push(dx), speed: () => bad, schedule: () => 1, cancel: () => {} });
      b.add(3, 0, 0); b.flush();
      expect(sent).toEqual([3]);
    }
  });
  it('flush() sends the rest immediately and cancels the frame', () => {
    const t = setup();
    t.b.add(3, 4, 0); t.b.add(2, 1, 500);
    expect(t.pending()).toBe(true);
    t.b.flush();
    expect(t.sent).toEqual([[3, 4], [2, 1]]);
    expect(t.pending()).toBe(false);
  });
  it('stop() cancels the frame and sends nothing more', () => {
    const t = setup();
    t.b.add(5, 5, 0); t.b.add(7, 7, 500);
    t.b.stop();
    t.fire();
    t.b.flush();
    expect(t.sent).toEqual([[5, 5]]);
    expect(t.pending()).toBe(false);
  });
  it('never sends 0,0', () => {
    const t = setup();
    t.b.add(0.3, 0.3); t.fire(); t.b.flush();
    t.b.add(0, 0); t.fire(); t.b.flush();
    t.b.flush();
    expect(t.sent).toEqual([]);
    for (let i = 0; i < 20; i++) { t.b.add(0.1, 0, i * 16); t.fire(); }
    for (const s of t.sent) expect(s).not.toEqual([0, 0]);
  });
  it('ignores NaN and Infinity', () => {
    const t = setup();
    t.b.add(NaN, 1); t.b.add(Infinity, 0); t.b.flush();
    expect(t.sent).toEqual([]);
  });
});
