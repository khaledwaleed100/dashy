import {
  CUBE, CubeColours, CubeGeometry, REST, SLOW_CUBE, TINY, drawCubes, endPull, goneTarget,
  houseCells, makeGrid, openingPath, pullToRadius,
} from './cubes';

type Point = [number, number];
type Rect = { x: number; y: number; w: number; h: number };

const sizes: Point[] = [[360, 780], [412, 915], [800, 360]];
const colours: CubeColours = {
  accent: '#5eead4', accent2: '#7aa7ff', fade: 'rgb(6 11 20)', fadeClear: 'rgb(6 11 20 / 0)', ink: '#eef6ff',
};
/** where the house sits: bottom centre */
const house = (w: number, h: number): Point => [w / 2, h - 42];

/** the hole's corners: the polygon less the page's own outline around it */
const hole = (path: string): Point[] => {
  const all = path.slice(path.indexOf(',') + 1, -1).split(',')
    .map((p) => p.trim().split(' ').map(parseFloat) as Point);
  return all.slice(5, -2);
};
/** even-odd: is the point still painted by the clipped page? */
const painted = (path: string, x: number, y: number): boolean => {
  const pts = path.replace(/^polygon\((evenodd,)?/, '').slice(0, -1).split(',')
    .map((p) => p.trim().split(' ').map(parseFloat) as Point);
  let inside = false;
  pts.forEach(([ax, ay], i) => {
    const [bx, by] = pts[(i + 1) % pts.length];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  });
  return inside;
};

const fake = () => {
  const rects: Rect[] = [];
  const gradient = () => ({ addColorStop: () => undefined });
  const ctx = {
    globalAlpha: 1,
    fillStyle: '' as unknown,
    clearRect: () => (rects.length = 0),
    fillRect: (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h }),
    createRadialGradient: gradient,
    createLinearGradient: gradient,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rects };
};
const draw = (g: CubeGeometry, pull: number) => {
  const { ctx, rects } = fake();
  drawCubes(ctx, g, pull, colours);
  return rects;
};
/** everything but the bottom fade, which is as wide as the page */
const squares = (g: CubeGeometry, pull: number) => draw(g, pull).filter((r) => r.w < g.w);

describe('houseCells', () => {
  it('is a house, centred and mirrored', () => {
    const cells = houseCells();
    const keys = new Set(cells.map(([x, y]) => `${x},${y}`));
    expect(cells.length).toBe(44);
    expect(cells.every(([x, y]) => keys.has(`${-x},${y}`))).toBe(true);
    expect(Math.min(...cells.map((c) => c[1]))).toBe(-3.5);
    expect(Math.max(...cells.map((c) => c[1]))).toBe(3.5);
  });
});

describe('openingPath', () => {
  it('is empty when nothing is open', () => {
    expect(openingPath(360, 780, 180, 738, 0)).toBe('');
    expect(openingPath(360, 780, 180, 738, pullToRadius(REST))).toBe('');
    expect(openingPath(360, 780, 180, 738, pullToRadius(TINY))).toBe('');
  });

  it('centres the hole on the house, also off the grid', () => {
    // high enough that the page's bottom edge does not cut the hole
    for (const [cx, cy] of [[180, 600], [187.5, 611]]) {
      const pts = hole(openingPath(375, 780, cx, cy, 90));
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(cx);
      expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - cy)).toBeLessThanOrEqual(CUBE / 2);
      // along whole cubes: columns from the house, rows from the bottom edge
      expect(xs.every((x) => Math.abs((x - cx) % CUBE) < 1e-6)).toBe(true);
      expect(ys.every((y) => Math.abs((780 - y) % CUBE) < 1e-6)).toBe(true);
    }
  });

  it('stays inside the page for a small radius', () => {
    const pts = hole(openingPath(360, 780, 180, 738, 40));
    expect(pts.length).toBeGreaterThan(0);
    expect(pts.every(([x, y]) => x >= 0 && x <= 360 && y >= 0 && y <= 780)).toBe(true);
  });

  it('hides all four corners at the final radius', () => {
    for (const [w, h] of sizes) {
      const [cx, cy] = house(w, h);
      const path = openingPath(w, h, cx, cy, pullToRadius(endPull(makeGrid(w, h, cx, cy))));
      for (const [x, y] of [[1, 1], [w - 1, 1], [1, h - 1], [w - 1, h - 1], [w / 2, h / 2]]) {
        expect(painted(path, x, y)).toBe(false);
      }
    }
  });

  it('takes 32 px cubes and a zero size', () => {
    const xs = hole(openingPath(360, 780, 180, 738, 90, SLOW_CUBE)).map((p) => p[0]);
    expect(xs.every((x) => (x - 180) % SLOW_CUBE === 0)).toBe(true);
    expect(openingPath(0, 780, 0, 738, 500)).toBe('');
    expect(openingPath(360, 0, 180, 0, 500)).toBe('');
  });
});

describe('makeGrid', () => {
  it('covers the whole page, off the grid too', () => {
    for (const [w, h, cx, cy, cube] of [[360, 780, 180, 738, 20], [413, 915, 201.3, 866, 32]]) {
      const { cells } = makeGrid(w, h, cx, cy, cube);
      for (let x = 0; x <= w; x += 7) {
        for (let y = 0; y <= h; y += 7) {
          expect(cells.some((c) => x >= c.x && x <= c.x + cube && y >= c.y && y <= c.y + cube)).toBe(true);
        }
      }
    }
  });
});

describe('the pull', () => {
  it('opens more the further it goes', () => {
    expect(pullToRadius(REST)).toBe(0);
    expect(pullToRadius(200)).toBeGreaterThan(pullToRadius(150));
  });

  it('ends past every cube, and at least one and a half pages out', () => {
    for (const [w, h] of sizes) {
      const g = makeGrid(w, h, ...house(w, h));
      expect(goneTarget(g)).toBeGreaterThanOrEqual(h * 1.5);
      expect(goneTarget(g)).toBeGreaterThan(endPull(g));
    }
  });
});

describe('drawCubes', () => {
  const g = makeGrid(360, 780, 180, 738);
  const n = houseCells().length;

  it('draws only the house and the fade at rest', () => {
    expect(draw(g, REST).length).toBe(n + 1);
    expect(squares(g, REST).every((r) => r.w < 6)).toBe(true);
  });

  it('draws cubes half way', () => {
    expect(squares(g, 400).length).toBeGreaterThan(n);
  });

  it('leaves nothing at the end', () => {
    for (const [w, h] of sizes) {
      for (const cube of [CUBE, SLOW_CUBE]) {
        const grid = makeGrid(w, h, ...house(w, h), cube);
        expect(draw(grid, endPull(grid))).toEqual([]);
      }
    }
  });

  it('shrinks the house', () => {
    const width = (pull: number) => {
      const xs = squares(g, pull).flatMap((r) => [r.x, r.x + r.w]);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(width(TINY)).toBeLessThan(width(REST) * 0.7);
  });

  it('does not throw at zero size', () => {
    for (const pull of [0, REST, 500]) {
      expect(() => draw(makeGrid(0, 0, 0, 0), pull)).not.toThrow();
    }
  });
});
