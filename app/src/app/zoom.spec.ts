import { createZoom } from './zoom';

const box = { w: 300, h: 200 };
const content = { w: 600, h: 400 }; // fits at 0.5: the picture fills the box exactly
type Z = ReturnType<typeof createZoom>;

const make = (b = box, c = content) => { const z = createZoom({}); z.reset(b, c); return z; };
let t = 0;
const down = (z: Z, id: number, x: number, y: number) => z.pointerDown({ id, x, y, t: (t += 1) });
const move = (z: Z, id: number, x: number, y: number) => z.pointerMove({ id, x, y, t: (t += 1) });
const up = (z: Z, id: number, x: number, y: number) => z.pointerUp({ id, x, y, t: (t += 1) });
const tap = (z: Z, x: number, y: number) => { down(z, 1, x, y); up(z, 1, x, y); };
/** which picture point (in fitted pixels) is under a box point */
const under = (z: Z, x: number, y: number) => ({ x: (x - z.view().x) / z.view().scale, y: (y - z.view().y) / z.view().scale });
/** two fingers about (cx,cy), going from d0 to d1 apart */
const pinch = (z: Z, cx: number, cy: number, d0: number, d1: number) => {
  down(z, 1, cx - d0 / 2, cy); down(z, 2, cx + d0 / 2, cy);
  move(z, 1, cx - d1 / 2, cy); move(z, 2, cx + d1 / 2, cy);
};

describe('createZoom', () => {
  beforeEach(() => { t = 1000; });

  it('starts at fit and fills the box', () => {
    const z = make();
    expect(z.view()).toEqual({ scale: 1, x: 0, y: 0 });
    expect(z.fitted()).toEqual({ w: 300, h: 200 });
  });

  it('centres a picture with a different shape', () => {
    const z = make({ w: 300, h: 400 });
    expect(z.fitted()).toEqual({ w: 300, h: 200 });
    expect(z.view()).toEqual({ scale: 1, x: 0, y: 100 });
  });

  it('doubling the finger distance doubles the scale and keeps the midpoint fixed', () => {
    const z = make();
    const before = under(z, 100, 80);
    pinch(z, 100, 80, 40, 80);
    expect(z.view().scale).toBeCloseTo(2, 9);
    expect(under(z, 100, 80).x).toBeCloseTo(before.x, 9);
    expect(under(z, 100, 80).y).toBeCloseTo(before.y, 9);
    expect(z.view().x).toBeCloseTo(-100, 9);
    expect(z.view().y).toBeCloseTo(-80, 9);
  });

  it('keeps the midpoint fixed on a second pinch from an already zoomed view', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    up(z, 1, 110, 100); up(z, 2, 190, 100);
    const before = under(z, 120, 90);
    pinch(z, 120, 90, 50, 75);
    expect(z.view().scale).toBeCloseTo(3, 9);
    expect(under(z, 120, 90).x).toBeCloseTo(before.x, 9);
    expect(under(z, 120, 90).y).toBeCloseTo(before.y, 9);
  });

  it('clamps the scale at the maximum and the minimum', () => {
    const z = make();
    pinch(z, 150, 100, 10, 1000);
    expect(z.view().scale).toBe(6);
    move(z, 1, 149, 100); move(z, 2, 151, 100);
    expect(z.view()).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('never shows empty space when zoomed in', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80); // 2x: 600x400 in 300x200
    up(z, 1, 110, 100); up(z, 2, 190, 100);
    down(z, 3, 10, 10); move(z, 3, 2000, 2000);
    expect(z.view().x).toBe(0);
    expect(z.view().y).toBe(0);
    move(z, 3, -2000, -2000);
    expect(z.view().x).toBe(-300);
    expect(z.view().y).toBe(-200);
  });

  it('a picture smaller than the box on one axis stays centred on that axis', () => {
    const z = make({ w: 300, h: 600 });
    pinch(z, 150, 300, 40, 80); // 2x: 600x400, still shorter than the box
    expect(z.view().y).toBe(100);
  });

  it('at fit, a one finger drag does not move the picture', () => {
    const z = make();
    down(z, 1, 50, 50); move(z, 1, 90, 90);
    expect(z.view()).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('one finger pans by the finger delta', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    up(z, 1, 110, 100); up(z, 2, 190, 100);
    const a = z.view();
    down(z, 3, 100, 100); move(z, 3, 130, 80);
    expect(z.view().x).toBeCloseTo(a.x + 30, 9);
    expect(z.view().y).toBeCloseTo(a.y - 20, 9);
  });

  it('lifting one finger of a pinch carries on as a pan without a jump', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    const a = z.view();
    up(z, 1, 110, 100);
    expect(z.view()).toEqual(a);
    move(z, 2, 190, 100); // the other finger has not moved
    expect(z.view()).toEqual(a);
    move(z, 2, 200, 105);
    expect(z.view().x).toBeCloseTo(a.x + 10, 9);
    expect(z.view().y).toBeCloseTo(a.y + 5, 9);
  });

  it('double tap zooms to 2.5x at the tap point, and a second double tap returns to fit', () => {
    const z = make();
    const before = under(z, 100, 80);
    tap(z, 100, 80); tap(z, 102, 81);
    expect(z.view().scale).toBe(2.5);
    expect(under(z, 102, 81).x).toBeCloseTo(under(make(), 102, 81).x, 9);
    expect(Math.abs(under(z, 100, 80).x - before.x)).toBeLessThan(2);
    tap(z, 100, 80); tap(z, 100, 80);
    expect(z.view()).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('two slow taps, two far taps, a drag or a pinch are not a double tap', () => {
    const z = make();
    tap(z, 100, 80); t += 500; tap(z, 100, 80);
    t += 500; tap(z, 20, 20); tap(z, 200, 150);
    t += 500; down(z, 1, 100, 80); move(z, 1, 160, 80); up(z, 1, 160, 80); tap(z, 160, 80);
    t += 500; down(z, 1, 100, 80); down(z, 2, 101, 80); up(z, 2, 101, 80); up(z, 1, 100, 80); tap(z, 100, 80);
    expect(z.view().scale).toBe(1);
  });

  it('ignores moves, ups and cancels of unknown ids', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    const a = z.view();
    move(z, 9, 0, 0); up(z, 9, 0, 0); z.pointerCancel({ id: 9, x: 0, y: 0 });
    expect(z.view()).toEqual(a);
  });

  it('clear() forgets fingers whose lift was lost', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    z.clear();
    const a = z.view();
    move(z, 1, 0, 0);
    expect(z.view()).toEqual(a);
    down(z, 3, 100, 100); move(z, 3, 110, 100);
    expect(z.view().scale).toBe(a.scale);
    expect(z.view().x).toBeCloseTo(a.x + 10, 9);
  });

  it('reset() returns to fit for a new picture; setBox() keeps the zoom and re-clamps', () => {
    const z = make();
    pinch(z, 150, 100, 40, 80);
    z.setBox({ w: 200, h: 200 });
    expect(z.view().scale).toBeCloseTo(2, 9);
    expect(z.view().x).toBeGreaterThanOrEqual(200 - z.fitted().w * 2);
    z.reset(box, { w: 400, h: 400 });
    expect(z.view()).toEqual({ scale: 1, x: 50, y: 0 });
  });

  it('setBox() keeps the centre of a zoomed view (rotation)', () => {
    const z = make();
    pinch(z, 100, 80, 40, 80);
    const mid = under(z, 150, 100);
    z.setBox({ w: 600, h: 400 }); // the fitted picture doubles
    expect(z.view().scale).toBeCloseTo(2, 9);
    expect(under(z, 300, 200).x).toBeCloseTo(mid.x * 2, 9);
    expect(under(z, 300, 200).y).toBeCloseTo(mid.y * 2, 9);
    z.setBox({ w: 0, h: 0 });
    z.setBox({ w: 600, h: 400 });
    expect(under(z, 300, 200).x).toBeCloseTo(mid.x * 2, 9);
  });

  it('an unmeasured box does not produce NaN', () => {
    const z = make({ w: 0, h: 0 });
    pinch(z, 0, 0, 40, 80);
    expect(Object.values(z.view()).every(Number.isFinite)).toBe(true);
  });

  it('reveal() brings a point into view when zoomed in, moves nothing already well inside, and stays inside the edges', () => {
    const z = make();
    z.reveal(1, 1);
    expect(z.view().scale).toBe(1);
    pinch(z, 100, 80, 40, 80);
    const at = () => ({ x: z.view().x + 0.7 * z.fitted().w * 2, y: z.view().y + 0.5 * z.fitted().h * 2 });
    z.reveal(0.7, 0.5);
    expect(at().x).toBeLessThanOrEqual(225.001);
    const v = z.view();
    z.reveal(0.7, 0.5);
    expect(z.view()).toEqual(v);
    z.reveal(1, 1);
    expect(z.view().x + z.fitted().w * 2).toBeGreaterThanOrEqual(299.999);
  });
});
