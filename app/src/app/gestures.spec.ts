import { describe, it, expect } from 'vitest';
import { createGestures, type PadAction, type PadEvent } from './gestures';

type Step = [PadEvent['type'], number, number, number, number]; // type, id, x, y, t
const run = (steps: Step[], opts?: Parameters<typeof createGestures>[1]) => {
  const out: PadAction[] = [];
  const g = createGestures((a) => out.push(a), opts);
  for (const [type, id, x, y, t] of steps) g.feed({ type, id, x, y, t });
  return { out, g };
};
const sum = (out: PadAction[], kind: 'move' | 'scroll') =>
  out.reduce((s, a) => (a.a === kind ? { dx: s.dx + a.dx, dy: s.dy + a.dy } : s), { dx: 0, dy: 0 });
const clicks = (out: PadAction[]) => out.filter((a) => a.a === 'click');
const kinds = (out: PadAction[]) => out.map((a) => a.a);

describe('gestures: one finger', () => {
  it('a 40 px drag emits moves summing to the finger delta', () => {
    const steps: Step[] = [['down', 1, 100, 100, 0]];
    for (let i = 1; i <= 10; i++) steps.push(['move', 1, 100 + i * 4, 100 + i * 2, i * 16]);
    steps.push(['up', 1, 140, 120, 200]);
    const { out } = run(steps);
    expect(sum(out, 'move')).toEqual({ dx: 40, dy: 20 });
    expect(clicks(out)).toEqual([]);
    expect(kinds(out).every((k) => k === 'move')).toBe(true);
  });

  // [name, finger path (dx of final point), press ms, expected clicks, expect moves]
  const table: Array<[string, number, number, number, boolean]> = [
    ['quick tap, no movement', 0, 100, 1, false],
    ['tap with 3 px of jitter', 3, 100, 1, false],
    ['tap at exactly the slop (6 px)', 6, 100, 1, false],
    ['8 px of movement is a move, never a click', 8, 100, 0, true],
    ['slow press without movement never clicks', 0, 600, 0, false],
    ['press exactly at tapMs still clicks', 0, 220, 1, false],
    ['press just over tapMs does not click', 0, 221, 0, false],
  ];
  for (const [name, dx, ms, nClicks, moves] of table) {
    it(name, () => {
      const { out } = run([['down', 1, 50, 50, 0], ['move', 1, 50 + dx / 2, 50, ms / 2], ['move', 1, 50 + dx, 50, ms - 1], ['up', 1, 50 + dx, 50, ms]]);
      expect(clicks(out).length).toBe(nClicks);
      expect(out.some((a) => a.a === 'move')).toBe(moves);
      if (nClicks) expect(clicks(out)[0]).toEqual({ a: 'click', b: 'left' });
    });
  }

  it('jitter that wanders under the slop and back never moves or mis-clicks', () => {
    const steps: Step[] = [['down', 1, 10, 10, 0]];
    const wob = [[2, 1], [-3, 2], [4, -3], [-2, -4], [3, 3], [0, 0]];
    wob.forEach(([x, y], i) => steps.push(['move', 1, 10 + x, 10 + y, 10 + i * 10]));
    steps.push(['up', 1, 10, 10, 90]);
    const { out } = run(steps);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });

  it('once the slop is passed the whole travel is reported, and returning does not click', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['move', 1, 7, 0, 20], ['move', 1, 0, 0, 40], ['up', 1, 0, 0, 60]]);
    expect(clicks(out)).toEqual([]);
    expect(sum(out, 'move')).toEqual({ dx: 0, dy: 0 });
  });
});

describe('gestures: drag', () => {
  it('tap, then touch again within dragHoldMs and move: down, moves, up', () => {
    const { out } = run([
      ['down', 1, 0, 0, 0], ['up', 1, 0, 0, 80],
      ['down', 2, 0, 0, 200], ['move', 2, 10, 0, 220], ['move', 2, 30, 0, 240], ['up', 2, 30, 0, 300],
    ]);
    // a slop-sized part (6 px) of the crossing move goes out BEFORE `down left`, the rest (4 px) after it
    expect(out).toEqual([
      { a: 'click', b: 'left' },
      { a: 'move', dx: 6, dy: 0 }, { a: 'down', b: 'left' }, { a: 'move', dx: 4, dy: 0 }, { a: 'move', dx: 20, dy: 0 }, { a: 'up', b: 'left' },
    ]);
    expect(sum(out, 'move')).toEqual({ dx: 30, dy: 0 });
  });
  it('drag may last much longer than tapMs', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 3000], ['up', 1, 20, 0, 6000]]);
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up']);
  });
  it('touching again after dragHoldMs is an ordinary move', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 401], ['move', 1, 20, 0, 420], ['up', 1, 20, 0, 440]]);
    expect(kinds(out)).toEqual(['click', 'move']);
  });
  it('tap then tap again quickly is two clicks (a double click), no drag', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 120], ['up', 1, 0, 0, 170]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }, { a: 'click', b: 'left' }]);
  });
  it('a third quick touch after a double click is not a drag', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 120], ['up', 1, 0, 0, 170], ['down', 1, 0, 0, 200], ['move', 1, 30, 0, 220], ['up', 1, 30, 0, 240]]);
    expect(kinds(out)).toEqual(['click', 'click', 'move']);
  });
  it('a plain drag (no tap before) never presses the button', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['move', 1, 30, 0, 20], ['up', 1, 30, 0, 40]]);
    expect(kinds(out)).not.toContain('down');
    expect(kinds(out)).not.toContain('up');
  });
  it('cancel during a drag emits up left, then nothing is stuck', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120], ['cancel', 1, 20, 0, 140]]);
    expect(out.filter((a) => a.a === 'up')).toEqual([{ a: 'up', b: 'left' }]);
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up']);
  });
  it('reset() during a drag emits up left exactly once', () => {
    const { out, g } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120]]);
    g.reset(); g.reset();
    expect(out.filter((a) => a.a === 'up').length).toBe(1);
    g.feed({ type: 'up', id: 1, x: 20, y: 0, t: 200 }); // the late lift after reset is harmless
    expect(out.filter((a) => a.a === 'up').length).toBe(1);
    expect(clicks(out).length).toBe(1);
  });
  it('a second finger landing during a drag releases the button first, then it is a scroll gesture', () => {
    const { out } = run([
      ['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120],
      ['down', 2, 50, 50, 140], ['move', 1, 20, 28, 160], ['move', 2, 50, 78, 160], ['up', 1, 20, 28, 200], ['up', 2, 50, 78, 210],
    ]);
    const upAt = out.findIndex((a) => a.a === 'up');
    const scrollAt = out.findIndex((a) => a.a === 'scroll');
    expect(upAt).toBeGreaterThan(-1);
    expect(upAt).toBeLessThan(scrollAt);
    expect(clicks(out).length).toBe(1); // only the first tap
  });
  it('a drag candidate that is abandoned by a second finger never presses the button', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['down', 2, 40, 0, 120], ['up', 1, 0, 0, 150], ['up', 2, 40, 0, 160]]);
    expect(kinds(out)).toEqual(['click', 'click']); // first tap; then the two-finger tap is a right click
    expect(out[1]).toEqual({ a: 'click', b: 'right' });
  });
});

describe('gestures: two fingers', () => {
  it('a two-finger tap emits exactly one right click and never a left click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 10], ['up', 1, 10, 10, 90], ['up', 2, 80, 10, 100]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('right click works when the first finger touched noticeably earlier (but within tapMs)', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 120], ['up', 2, 80, 10, 150], ['up', 1, 10, 10, 160]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('the second finger landing cancels the pending single-finger click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 30], ['up', 1, 10, 10, 60]]);
    expect(clicks(out).filter((c) => c.a === 'click' && c.b === 'left')).toEqual([]);
    const second = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 30], ['up', 2, 80, 10, 60], ['up', 1, 10, 10, 70]]);
    expect(second.out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('a slow two-finger press does not right click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 10], ['up', 1, 10, 10, 500], ['up', 2, 80, 10, 520]]);
    expect(out).toEqual([]);
  });
  it('the remaining finger after a two-finger gesture is inert (no click, no move)', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 10], ['up', 2, 80, 10, 60], ['move', 1, 60, 60, 80], ['up', 1, 60, 60, 100]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('vertical two-finger drag of 28 px scrolls 2 notches down when fingers move up (dx 0)', () => {
    const steps: Step[] = [['down', 1, 10, 200, 0], ['down', 2, 60, 200, 5]];
    for (let i = 1; i <= 7; i++) steps.push(['move', 1, 10, 200 - i * 4, 10 + i * 16], ['move', 2, 60, 200 - i * 4, 10 + i * 16]);
    steps.push(['up', 1, 10, 172, 300], ['up', 2, 60, 172, 305]);
    const { out } = run(steps);
    expect(sum(out, 'scroll')).toEqual({ dx: 0, dy: 2 });
    expect(out.every((a) => a.a === 'scroll')).toBe(true);
    expect(out.every((a) => a.a === 'scroll' && Number.isInteger(a.dy) && a.dx === 0)).toBe(true);
  });
  it('fingers moving down scroll the page up (negative dy)', () => {
    const { out } = run([['down', 1, 10, 100, 0], ['down', 2, 60, 100, 5], ['move', 1, 10, 128, 50], ['move', 2, 60, 128, 50]]);
    expect(sum(out, 'scroll')).toEqual({ dx: 0, dy: -2 });
  });
  it('horizontal: fingers moving left scroll right (positive dx), dy 0', () => {
    const { out } = run([['down', 1, 200, 10, 0], ['down', 2, 200, 60, 5], ['move', 1, 172, 10, 50], ['move', 2, 172, 60, 50]]);
    expect(sum(out, 'scroll')).toEqual({ dx: 2, dy: 0 });
  });
  it('the fractional remainder is carried: 10 px then 10 px is 1 notch then 0, then 8 more makes the second', () => {
    const { out } = run([
      ['down', 1, 0, 100, 0], ['down', 2, 50, 100, 1],
      ['move', 1, 0, 90, 20], ['move', 2, 50, 90, 20], // 10 px: past slop, no notch yet
      ['move', 1, 0, 80, 40], ['move', 2, 50, 80, 40], // 20 px: 1 notch, 6 left
      ['move', 1, 0, 72, 60], ['move', 2, 50, 72, 60], // 28 px: 2 notches
    ]);
    expect(sum(out, 'scroll')).toEqual({ dx: 0, dy: 2 });
  });
  it('two-finger scroll never emits move, click or button actions', () => {
    const steps: Step[] = [['down', 1, 10, 200, 0], ['down', 2, 60, 200, 5]];
    for (let i = 1; i <= 20; i++) steps.push(['move', 1, 10 + i, 200 - i * 3, 10 + i * 10], ['move', 2, 60 + i, 200 - i * 3, 10 + i * 10]);
    steps.push(['up', 1, 30, 140, 400], ['up', 2, 80, 140, 405]);
    const { out } = run(steps);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((a) => a.a === 'scroll')).toBe(true);
  });
  it('jitter under the slop with two fingers neither scrolls nor breaks the right click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 5], ['move', 1, 13, 12, 20], ['move', 2, 78, 8, 20], ['up', 1, 13, 12, 80], ['up', 2, 78, 8, 90]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('a pinch (fingers spread, centre still) does not right click', () => {
    const { out } = run([['down', 1, 40, 100, 0], ['down', 2, 60, 100, 5], ['move', 1, 10, 100, 40], ['move', 2, 90, 100, 40], ['up', 1, 10, 100, 80], ['up', 2, 90, 100, 90]]);
    expect(out).toEqual([]); // no click and no stray scroll
  });
});

describe('gestures: odd input', () => {
  it('three fingers are ignored (no actions), including the lifts', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 2, 40, 0, 5], ['down', 3, 80, 0, 10], ['move', 1, 0, 50, 30], ['move', 2, 40, 50, 30], ['move', 3, 80, 50, 30], ['up', 3, 80, 50, 60], ['up', 2, 40, 50, 70], ['up', 1, 0, 50, 80]]);
    expect(out).toEqual([]);
  });
  it('a third finger landing after a scroll started stops further scrolling and clicks', () => {
    const { out } = run([['down', 1, 0, 100, 0], ['down', 2, 50, 100, 1], ['move', 1, 0, 70, 30], ['move', 2, 50, 70, 30], ['down', 3, 90, 90, 40], ['move', 1, 0, 0, 60], ['move', 2, 50, 0, 60], ['up', 3, 90, 90, 80], ['up', 1, 0, 0, 90], ['up', 2, 50, 0, 95]]);
    expect(sum(out, 'scroll')).toEqual({ dx: 0, dy: 2 });
    expect(clicks(out)).toEqual([]);
  });
  it('after three fingers all lift, the next touch works normally', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 2, 40, 0, 5], ['down', 3, 80, 0, 10], ['up', 1, 0, 0, 30], ['up', 2, 40, 0, 31], ['up', 3, 80, 0, 32], ['down', 1, 0, 0, 1000], ['up', 1, 0, 0, 1050]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });
  it('lifting fingers out of order never throws and never clicks with a stale position', () => {
    const g = createGestures(() => {});
    const out: PadAction[] = [];
    const g2 = createGestures((a) => out.push(a));
    for (const [type, id, x, y, t] of [['up', 9, 0, 0, 0], ['move', 9, 5, 5, 1], ['down', 1, 0, 0, 10], ['down', 2, 50, 0, 12], ['up', 1, 0, 0, 20], ['up', 1, 0, 0, 21], ['move', 1, 99, 99, 22], ['up', 2, 50, 0, 30]] as Step[]) g2.feed({ type, id, x, y, t });
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
    expect(() => {
      g.feed({ type: 'up', id: 9, x: 0, y: 0, t: 0 }); // lift of an unknown finger
      g.feed({ type: 'move', id: 9, x: 5, y: 5, t: 1 });
      g.feed({ type: 'down', id: 1, x: 0, y: 0, t: 10 });
      g.feed({ type: 'down', id: 2, x: 50, y: 0, t: 12 });
      g.feed({ type: 'up', id: 1, x: 0, y: 0, t: 20 });
      g.feed({ type: 'up', id: 1, x: 0, y: 0, t: 21 }); // duplicate lift
      g.feed({ type: 'move', id: 1, x: 99, y: 99, t: 22 }); // stale move
      g.feed({ type: 'up', id: 2, x: 50, y: 0, t: 30 });
    }).not.toThrow();
  });
  it('a stale move/up of a lifted finger emits nothing', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['move', 1, 90, 90, 60], ['up', 1, 90, 90, 70]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });
  it('cancel mid-gesture (not a drag) emits nothing and the next touch starts clean', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['cancel', 1, 0, 0, 20], ['up', 1, 0, 0, 40], ['down', 1, 0, 0, 500], ['up', 1, 0, 0, 540]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });
  it('cancel/up for an unknown id is ignored: it neither aborts a live drag nor clears tap memory', () => {
    const live = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120], ['cancel', 7, 0, 0, 130], ['up', 7, 0, 0, 135], ['move', 1, 30, 0, 140]]);
    expect(kinds(live.out)).toEqual(['click', 'move', 'down', 'move', 'move']); // still dragging, no up
    const memory = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['cancel', 1, 0, 0, 60], ['down', 1, 0, 0, 100], ['move', 1, 30, 0, 120]]);
    expect(kinds(memory.out)).toEqual(['click', 'move', 'down', 'move']); // the post-up cancel (lostpointercapture-like) did not erase the tap
  });
  it('cancel of a live finger aborts the gesture and forgets the tap', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['cancel', 1, 0, 0, 110], ['down', 1, 0, 0, 120], ['move', 1, 30, 0, 130], ['up', 1, 30, 0, 140]]);
    expect(kinds(out)).toEqual(['click', 'move']);
  });
  it('ignores events with non-finite numbers', () => {
    const { out } = run([['down', 1, NaN, 0, 0], ['up', 1, 0, 0, 10]]);
    expect(out).toEqual([]);
  });
  it('honours custom options', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['move', 1, 4, 0, 10], ['up', 1, 4, 0, 20]], { slop: 3 });
    expect(clicks(out)).toEqual([]);
    expect(sum(out, 'move').dx).toBe(4);
  });
});

describe('gestures: tap-then-hold, lost lifts, windows, axis lock', () => {
  it('tap, touch again, hold still 230 ms, lift: a second left click (double click)', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['up', 1, 0, 0, 330]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }, { a: 'click', b: 'left' }]);
  });
  it('...but not when held still longer than 500 ms', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['up', 1, 0, 0, 700]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });
  it('a third finger mid-drag releases the button and nothing else happens', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120], ['down', 2, 50, 0, 130], ['down', 3, 90, 0, 135], ['move', 1, 60, 0, 150], ['up', 3, 90, 0, 160], ['up', 2, 50, 0, 170], ['up', 1, 60, 0, 180]]);
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up']);
  });
  it('a repeated down for a known finger (missed lift) aborts a drag with up left and starts fresh', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 0, 0, 50], ['down', 1, 0, 0, 100], ['move', 1, 20, 0, 120], ['down', 1, 5, 5, 200], ['up', 1, 5, 5, 240]]);
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up', 'click']);
  });
  it('a missed lift does not disable the pad: the next touch works', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 1, 0, 0, 2000], ['up', 1, 0, 0, 2050]]);
    expect(out).toEqual([{ a: 'click', b: 'left' }]);
  });
  it('a finger still for 2 s, then a second lands and both drag up 60 px: scroll only, never move or click', () => {
    const steps: Step[] = [['down', 1, 10, 300, 0], ['down', 2, 60, 300, 2000]];
    for (let i = 1; i <= 6; i++) steps.push(['move', 1, 10, 300 - i * 10, 2000 + i * 16], ['move', 2, 60, 300 - i * 10, 2000 + i * 16]);
    steps.push(['up', 1, 10, 240, 2200], ['up', 2, 60, 240, 2210]);
    const { out } = run(steps);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((a) => a.a === 'scroll')).toBe(true);
    expect(sum(out, 'scroll')).toEqual({ dx: 0, dy: 4 });
  });
  it('a resting thumb for 2 s and a second finger that taps: no click', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 2, 80, 0, 2000], ['up', 2, 80, 0, 2050], ['down', 2, 80, 0, 2100], ['up', 2, 80, 0, 2150], ['up', 1, 0, 0, 2200]]);
    expect(out).toEqual([]);
  });
  it('two still fingers for 2 s, then a third lands: nothing', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 2, 50, 0, 10], ['down', 3, 100, 0, 2000], ['move', 1, 0, 40, 2020], ['move', 2, 50, 40, 2020], ['move', 3, 100, 40, 2020], ['up', 3, 100, 40, 2100], ['up', 2, 50, 40, 2110], ['up', 1, 0, 40, 2120]]);
    expect(out).toEqual([]);
  });
  it('a lost lift followed by reset() and a normal tap-then-drag still works', () => {
    const { out, g } = run([['down', 1, 0, 0, 0]]); // its up never arrives
    g.reset();
    for (const [type, id, x, y, t] of [['down', 2, 0, 0, 3000], ['up', 2, 0, 0, 3050], ['down', 3, 0, 0, 3100], ['move', 3, 20, 0, 3120], ['up', 3, 20, 0, 3200]] as Step[]) g.feed({ type, id, x, y, t });
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up']);
  });
  it('resting thumb: finger 2 scrolls, lifts, lands again and scrolls again: scroll in both strokes, no clicks or moves', () => {
    const stroke = (t0: number, y0: number): Step[] => [
      ['down', 2, 60, y0, t0], ['move', 1, 10, y0 - 15, t0 + 20], ['move', 2, 60, y0 - 30, t0 + 20], ['move', 2, 60, y0 - 60, t0 + 60], ['up', 2, 60, y0 - 60, t0 + 80],
    ];
    const first = run([['down', 1, 10, 300, 0], ...stroke(100, 300)]);
    const strokes = [...[['down', 1, 10, 300, 0]] as Step[], ...stroke(100, 300), ...stroke(1000, 300)];
    const { out } = run(strokes);
    expect(out.every((a) => a.a === 'scroll')).toBe(true);
    const one = sum(first.out, 'scroll').dy;
    expect(one).toBeGreaterThan(0);
    expect(sum(out, 'scroll').dy).toBeGreaterThanOrEqual(one * 2 - 1); // the second stroke scrolled as much again
  });
  it('after a three-finger gesture the pad stays inert until every finger is up', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['down', 2, 50, 0, 5], ['down', 3, 100, 0, 10], ['up', 3, 100, 0, 20], ['move', 1, 0, 60, 30], ['move', 2, 50, 60, 30], ['up', 2, 50, 60, 40], ['up', 1, 0, 60, 50]]);
    expect(out).toEqual([]);
  });
  it('two-finger tap: fingers landing 80 ms apart, first lifting 230 ms after its landing: right click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 80], ['up', 1, 10, 10, 230], ['up', 2, 80, 10, 240]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('two-finger tap: landing 80 ms apart, lifting at 150: right click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 80], ['up', 1, 10, 10, 150], ['up', 2, 80, 10, 155]]);
    expect(out).toEqual([{ a: 'click', b: 'right' }]);
  });
  it('two-finger tap: a slow press beyond the 350 ms cap gives no click', () => {
    const { out } = run([['down', 1, 10, 10, 0], ['down', 2, 80, 10, 200], ['up', 1, 10, 10, 360], ['up', 2, 80, 10, 365]]);
    expect(out).toEqual([]);
  });
  it('a 160 px vertical two-finger scroll with 20 px of sideways drift emits no sideways notch', () => {
    const steps: Step[] = [['down', 1, 10, 300, 0], ['down', 2, 60, 300, 1]];
    for (let i = 1; i <= 16; i++) steps.push(['move', 1, 10 + i * 1.25, 300 - i * 10, 10 + i * 16], ['move', 2, 60 + i * 1.25, 300 - i * 10, 10 + i * 16]);
    const { out } = run(steps);
    expect(sum(out, 'scroll').dx).toBe(0);
    expect(sum(out, 'scroll').dy).toBeGreaterThanOrEqual(10);
  });
  it('a non-finite up still releases a held drag; non-finite down/move are dropped', () => {
    const out: PadAction[] = [];
    const g = createGestures((a) => out.push(a));
    const f = (type: PadEvent['type'], id: number, x: number, y: number, t: number) => g.feed({ type, id, x, y, t });
    f('down', 1, 0, 0, 0); f('up', 1, 0, 0, 50); f('down', 1, 0, 0, 100); f('move', 1, 20, 0, 120);
    f('move', 1, NaN, 0, 130);
    f('up', 1, NaN, NaN, NaN);
    expect(kinds(out)).toEqual(['click', 'move', 'down', 'move', 'up']);
  });
  it('the final position on up counts: a lift that carries the finger past the slop is a move, not a click', () => {
    const { out } = run([['down', 1, 0, 0, 0], ['up', 1, 20, 0, 40]]);
    expect(out).toEqual([{ a: 'move', dx: 20, dy: 0 }]);
  });
});
