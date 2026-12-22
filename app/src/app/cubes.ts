/**
 * The pixel house and the cubes that open a page onto Home. Pure drawing and maths: no DOM lookups,
 * timers or Angular. Lengths are CSS pixels from the page's top-left corner. "Pull" is the one number
 * the movement runs on: REST is the standing house, more opens the page from the house outwards.
 */
export const CUBE = 20;
/** Cube size for a phone that drew a run too slowly. */
export const SLOW_CUBE = 32;
export const MAX_DPR = 2;
/** The house's centre above the bottom of the page. */
export const HOUSE_LIFT = 42;

/** The pull of the standing house, and of the small one shown while the page is scrolled. */
export const REST = 51;
export const TINY = 30;
/** Lowest pull any movement reaches, and lowest under a finger. */
export const PULL_FLOOR = 20;
export const DRAG_FLOOR = 40;
/** A release above this goes Home. */
export const PULL_LIMIT = 150;
/** Pull gained per pixel of finger travel, and the travel still counted as a press. */
export const DRAG_GAIN = 1.3;
export const TAP_SLOP = 8;
/** A page arrives from this many page heights of pull, down to REST. */
export const ENTER_PULL = 1.3;
/** Leaving aims this many page heights out, and counts as done this far short of its aim. */
export const GONE_PULL = 1.5;
export const GONE_SLACK = 60;
/** Spring stiffness and damping of each movement, per frame. */
export const SPRINGS = {
  enter: { k: 0.075, d: 0.62 },
  drag: { k: 0.45, d: 0.5 },
  back: { k: 0.16, d: 0.72 },
  gone: { k: 0.03, d: 0.8 },
} as const;

/** A hole smaller than this is not opened. */
const MIN_OPENING = 14;
/** Widest soft edge of the spreading front. */
const MAX_BAND = 130;
/** The house is gone from this pull on. */
const HOUSE_GONE = 330;
const HIDDEN = 'polygon(0 0,0 0,0 0)';

const HOUSE = [
  '....#....', '...###...', '..#####..', '.#######.',
  '#########', '.#######.', '.###.###.', '.###.###.',
];
/** Each house cube's centre from the house's centre, in house cubes. */
const HOUSE_CELLS: readonly (readonly [number, number])[] = HOUSE.flatMap((row, j) =>
  [...row].flatMap((c, i) => (c === '#' ? [[i - 4, j - 3.5] as const] : [])),
);

export interface Cell {
  x: number;
  y: number;
  /** From the house's centre to the cell's. */
  dist: number;
  /** 0 to 1, fixed per cell, so the front is ragged but the same every run. */
  jitter: number;
}

export interface CubeGeometry {
  w: number;
  h: number;
  /** The house's centre. */
  cx: number;
  cy: number;
  cube: number;
  cells: readonly Cell[];
}

/** Any CSS colours. */
export interface CubeColours {
  /** Cubes and resting house at the house, and far from it. */
  accent: string;
  accent2: string;
  /** The page colour under the house, and the same colour fully transparent. */
  fade: string;
  fadeClear: string;
  /** The house while it is being pulled. */
  ink: string;
}

export function houseCells(): [number, number][] {
  return HOUSE_CELLS.map(([x, y]) => [x, y]);
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const front = (pull: number) => Math.max(0, (pull - REST) * 1.15);
const band = (pull: number) => Math.min(MAX_BAND, 18 + pull * 0.32);

/** The hole's radius for a pull: a little behind the front of the cubes, so they cover its edge. */
export function pullToRadius(pull: number): number {
  return Math.max(0, front(pull) - band(pull) * 0.12);
}

/**
 * The page's `clip-path` with a stepped hole round (cx, cy): columns of whole cubes from cx, rows
 * from the bottom edge. '' when nothing is open.
 */
export function openingPath(
  w: number, h: number, cx: number, cy: number, radius: number, cube = CUBE,
): string {
  if (w <= 0 || h <= 0 || radius < MIN_OPENING) return '';
  if (radius >= Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy))) return HIDDEN;
  const right: string[] = [];
  const left: string[] = [];
  for (let j = Math.ceil(h / cube) - 1; j >= 0; j--) {
    const top = h - (j + 1) * cube;
    const dy = top + cube / 2 - cy;
    const half = Math.abs(dy) < radius ? Math.round(Math.sqrt(radius ** 2 - dy ** 2) / cube) : 0;
    if (!half) continue;
    const x = half * cube;
    right.push(`${cx + x}px ${top}px`, `${cx + x}px ${top + cube}px`);
    // built downwards, walked back upwards
    left.unshift(`${cx - x}px ${top + cube}px`, `${cx - x}px ${top}px`);
  }
  if (!right.length) return '';
  const loop = [...right, ...left, right[0]].join(',');
  return `polygon(evenodd,0 0,${w}px 0,${w}px ${h}px,0 ${h}px,0 0,${loop},0 0)`;
}

/** The cells of the whole page; make one per size, house place and cube size. */
export function makeGrid(w: number, h: number, cx: number, cy: number, cube = CUBE): CubeGeometry {
  const cells: Cell[] = [];
  if (w > 0 && h > 0) {
    const x0 = cx - Math.ceil(cx / cube) * cube;
    const nx = Math.ceil((w - x0) / cube);
    const ny = Math.ceil(h / cube);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cube;
        const y = h - (j + 1) * cube;
        const noise = Math.sin(i * 127.1 + j * 311.7) * 43758.5;
        const dist = Math.hypot(x + cube / 2 - cx, y + cube / 2 - cy);
        cells.push({ x, y, dist, jitter: noise - Math.floor(noise) });
      }
    }
  }
  return { w, h, cx, cy, cube, cells };
}

/** The first pull at which no cube, house or page is left. */
export function endPull(g: CubeGeometry): number {
  const far = g.cells.reduce((max, c) => Math.max(max, c.dist), 0);
  return Math.max(HOUSE_GONE, Math.ceil(REST + far / 1.15 + MAX_BAND) + 1);
}

/** What the leaving spring aims at; on a wide page GONE_PULL alone stops short of the corners. */
export function goneTarget(g: CubeGeometry): number {
  return Math.max(g.h * GONE_PULL, endPull(g) + GONE_SLACK);
}

/** Draws one whole frame. The context must already be scaled to CSS pixels. */
export function drawCubes(
  ctx: CanvasRenderingContext2D, geometry: CubeGeometry, pull: number, colours: CubeColours,
): void {
  const { w, h, cx, cy, cube, cells } = geometry;
  ctx.clearRect(0, 0, w, h);
  if (w <= 0 || h <= 0) return;

  const pulled = clamp01((pull - REST) / 60);
  if (pulled < 1) {
    const top = cy - 68;
    const shade = ctx.createLinearGradient(0, top, 0, top + 110);
    shade.addColorStop(0, colours.fadeClear);
    shade.addColorStop(0.55, colours.fade);
    shade.addColorStop(1, colours.fade);
    ctx.globalAlpha = 1 - pulled;
    ctx.fillStyle = shade;
    ctx.fillRect(0, top, w, h - top);
  }

  const glow = ctx.createRadialGradient(cx, cy, 20, cx, cy, h * 0.8);
  glow.addColorStop(0, colours.accent);
  glow.addColorStop(1, colours.accent2);
  ctx.fillStyle = glow;

  const reach = front(pull);
  if (reach > 0) {
    const soft = band(pull);
    const size = cube - 2;
    for (const { x, y, dist, jitter } of cells) {
      // below 0 the cube is lighting up, above 0 it is shrinking away
      const t = (reach - dist) / soft + (jitter - 0.5) * 0.7;
      if (t < -0.45 || t > 0.8) continue;
      if (t < 0) {
        ctx.globalAlpha = ((t + 0.45) / 0.45) * 0.85;
        ctx.fillRect(x + 1, y + 1, size, size);
      } else {
        const side = size * (1 - t / 0.8);
        ctx.globalAlpha = 1;
        ctx.fillRect(x + (cube - side) / 2, y + (cube - side) / 2, side, side);
      }
    }
  }

  const alpha = clamp01((HOUSE_GONE - pull) / 110);
  if (alpha > 0) {
    const unit = Math.min(1, pull / REST) * 5.4 + pulled * 1.8;
    const spread = 1 + Math.max(0, pull - 120) / 60;
    const gap = unit > 3 ? 0.8 : 0.3;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pulled > 0.25 ? colours.ink : glow;
    for (const [i, j] of HOUSE_CELLS) {
      const x = cx + i * unit * spread - unit / 2;
      const y = cy + j * unit * spread - unit / 2;
      ctx.fillRect(x, y, unit - gap, unit - gap);
    }
  }
  ctx.globalAlpha = 1;
}
