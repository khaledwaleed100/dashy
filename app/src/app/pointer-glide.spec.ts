import { PointerGlide } from './pointer-glide';

describe('PointerGlide: the pointer on the live screen between pictures', () => {
  let now = 0;
  beforeEach(() => { now = 1000; });
  const make = () => new PointerGlide(() => now);
  const pic = (g: PointerGlide, x: number, y: number, asked = g.mark()) => { now += 10; g.picture({ x, y, w: 1000, h: 600 }, asked); now += 10; };
  const settle = (g: PointerGlide) => { for (let i = 0; i < 60 && g.step(); i++) { /* a frame */ } };

  it('starts where the first picture says, without sliding there', () => {
    const g = make();
    pic(g, 500, 300);
    expect(g.at()).toEqual({ x: 500, y: 300 });
    expect(g.step()).toBe(false);
  });

  it('moves as soon as the finger does, before any new picture', () => {
    const g = make();
    pic(g, 500, 300);
    g.sent(40, -20);
    g.step();
    expect(g.at()!.x).toBeGreaterThan(500);
    settle(g);
    expect(g.at()!.x).toBeCloseTo(500 + 40 * 0.52, 0); // first guess: a 1920 wide screen shown 1000 wide
    expect(g.at()!.y).toBeCloseTo(300 - 20 * 0.52, 0);
  });

  it('glides to where the laptop really put it, in small steps', () => {
    const g = make();
    pic(g, 500, 300);
    pic(g, 700, 300); // moved at the laptop itself
    g.step();
    expect(g.at()!.x).toBeGreaterThan(500);
    expect(g.at()!.x).toBeLessThan(700);
    settle(g);
    expect(g.at()).toEqual({ x: 700, y: 300 });
  });

  it('learns how far the laptop really moves for a finger move', () => {
    const g = make();
    let x = 100;
    pic(g, x, 300);
    for (let i = 0; i < 12; i++) { g.sent(50, 0); x += 60; pic(g, x, 300); } // Windows speeds it up: 1.2 for each
    g.sent(100, 0);
    settle(g);
    expect(g.at()!.x - x).toBeGreaterThan(105);
    expect(g.at()!.x - x).toBeLessThan(125);
  });

  it('keeps the moves a picture was too early to show', () => {
    const g = make();
    pic(g, 500, 300);
    const asked = g.mark();
    now += 100;
    g.sent(100, 0); // after the laptop had taken the picture
    pic(g, 500, 300, asked);
    settle(g);
    expect(g.at()!.x).toBeCloseTo(552, 0);
    pic(g, 552, 300);
    settle(g);
    expect(g.at()!.x).toBeCloseTo(552, 0); // and does not count them twice
  });

  it('stays on the picture, and learns nothing from a pointer stopped at an edge', () => {
    const g = make();
    pic(g, 990, 300);
    g.sent(500, 0);
    settle(g);
    expect(g.at()!.x).toBe(1000);
    pic(g, 999, 300);
    g.sent(100, 0);
    pic(g, 999, 300);
    pic(g, 500, 300);
    g.sent(100, 0);
    settle(g);
    expect(g.at()!.x).toBeCloseTo(552, 0);
  });

  it('forgets everything with another screen or laptop', () => {
    const g = make();
    pic(g, 500, 300);
    g.reset();
    expect(g.at()).toBeNull();
    g.sent(10, 10); // nothing to move yet
    expect(g.step()).toBe(false);
  });

  it('keeps its place and what it learned when the same screen comes sharper', () => {
    const g = make();
    pic(g, 500, 300);
    g.picture({ x: 1000, y: 600, w: 2000, h: 1200 }, g.mark());
    expect(g.at()).toEqual({ x: 1000, y: 600 });
    g.sent(100, 0);
    settle(g);
    expect(g.at()!.x).toBeCloseTo(1000 + 104, 0);
  });

  // A finger moving steadily, over a link with this delay each way: how far the drawn pointer gets ahead of the truth,
  // and how far it ever steps backwards.
  const drag = (delay: number, grab: number) => {
    const g = make(), RATIO = 1.2 * 0.52, sent: { t: number; x: number }[] = [];
    const truth = (t: number) => 100 + sent.filter((s) => s.t <= t - delay).reduce((a, s) => a + s.x * RATIO, 0);
    let asked = g.mark(), askedAt = now, last = 100, back = 0, ahead = 0;
    g.picture({ x: 100, y: 300, w: 1000, h: 600 }, asked);
    asked = g.mark(); askedAt = now;
    for (let i = 0; i < 400; i++) {
      now += 16;
      if (i < 150) { g.sent(4, 0); sent.push({ t: now, x: 4 }); }
      if (now - askedAt >= 2 * delay + grab) {
        g.picture({ x: truth(askedAt + delay + grab), y: 300, w: 1000, h: 600 }, asked);
        asked = g.mark(); askedAt = now;
      }
      g.step();
      const x = g.at()!.x;
      back = Math.max(back, last - x);
      ahead = Math.max(ahead, x - truth(now + delay)); // where the laptop will have it once everything sent has landed
      last = x;
    }
    return { back, ahead, end: last - truth(now + delay) };
  };

  for (const [delay, grab] of [[16, 30], [16, 90], [80, 50], [150, 30], [150, 90], [300, 50]]) {
    it(`does not run ahead and snap back with ${delay} ms each way, ${grab} ms to grab`, () => {
      const r = drag(delay, grab);
      expect(r.back).toBeLessThan(8);
      expect(r.ahead).toBeLessThan(20);
      expect(Math.abs(r.end)).toBeLessThan(1);
    });
  }
});
