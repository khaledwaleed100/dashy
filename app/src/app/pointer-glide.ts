// The pointer drawn on the live screen. A picture arrives a few times a second at best, so between pictures the pointer
// is moved by what the finger just sent, and each picture corrects it. Windows speeds mouse movement up in its own way,
// so how far one step of the finger really goes is learned from the pictures. Positions are in the picture's pixels.
type Point = { x: number; y: number };
type Seen = { x: number; y: number; w: number; h: number };

const TYPICAL_SCREEN = 1920; // the first guess, until two pictures show the real ratio
const EASE = 0.45; // of the way left, each frame: quick, without jumps
const LEAST = 20; // a move smaller than this says too little about the ratio
const EDGE = 2;
const GRAB = 50; // ms the laptop takes to take the picture
const KEPT = 20_000; // ms of sent moves remembered: longer than a picture is ever waited for

export class PointerGlide {
  private total: Point = { x: 0, y: 0 }; // everything sent
  private history: (Point & { t: number })[] = [{ t: 0, x: 0, y: 0 }]; // the total after each move
  private seen: (Seen & { mark: Point }) | null = null; // the last picture, and what of the total it already shows
  private shown: Point | null = null;
  private gain = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** To be read when a picture is asked for, and given back with it. */
  mark(): number { return this.now(); }

  sent(dx: number, dy: number): void {
    this.total.x += dx;
    this.total.y += dy;
    const t = this.now();
    this.history.push({ t, ...this.total });
    while (this.history.length > 1 && this.history[1].t < t - KEPT) this.history.shift();
  }

  picture(p: Seen, asked: number): void {
    // Messages arrive in order, so the picture holds what was sent before it was asked for, and what came in the
    // moment the laptop took to grab the screen. Everything later is still to be added to it.
    const mark = this.totalAt(asked + GRAB);
    // a sharper or coarser picture of the same screen is the same place, measured in other pixels
    if (this.seen && this.seen.w !== p.w && sameShape(this.seen, p)) this.rescale(p.w / this.seen.w);
    const was = this.seen;
    const first = !was || !sameShape(was, p);
    if (first) this.gain = p.w / TYPICAL_SCREEN;
    else this.learn(was, p, mark);
    this.seen = { x: p.x, y: p.y, w: p.w, h: p.h, mark };
    if (first) this.shown = this.target();
  }

  /** Where to draw it now. Null until there is a picture. */
  at(): Point | null { return this.shown && { ...this.shown }; }

  /** One frame of the glide. False once it has arrived. */
  step(): boolean {
    const to = this.target(), from = this.shown;
    if (!to || !from || (to.x === from.x && to.y === from.y)) return false;
    const next = { x: from.x + (to.x - from.x) * EASE, y: from.y + (to.y - from.y) * EASE };
    this.shown = Math.hypot(to.x - next.x, to.y - next.y) < 0.5 ? to : next;
    return true;
  }

  reset(): void {
    this.seen = null;
    this.shown = null;
  }

  private totalAt(t: number): Point {
    let i = this.history.length - 1;
    while (i > 0 && this.history[i].t > t) i--;
    return { x: this.history[i].x, y: this.history[i].y };
  }

  private rescale(k: number): void {
    const s = this.seen!;
    this.seen = { x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k, mark: s.mark };
    if (this.shown) this.shown = { x: this.shown.x * k, y: this.shown.y * k };
    this.gain *= k;
  }

  private target(): Point | null {
    const s = this.seen;
    if (!s) return null;
    const within = (v: number, max: number) => Math.min(max, Math.max(0, v));
    return { x: within(s.x + (this.total.x - s.mark.x) * this.gain, s.w), y: within(s.y + (this.total.y - s.mark.y) * this.gain, s.h) };
  }

  private learn(was: Seen & { mark: Point }, now: Seen, mark: Point): void {
    const sent = Math.hypot(mark.x - was.mark.x, mark.y - was.mark.y);
    const edge = (p: Seen) => p.x <= EDGE || p.y <= EDGE || p.x >= p.w - EDGE || p.y >= p.h - EDGE;
    if (sent < LEAST || edge(was) || edge(now)) return;
    const ratio = Math.hypot(now.x - was.x, now.y - was.y) / sent;
    if (ratio < 0.1 || ratio > 5) return; // the laptop's own mouse moved, or a window caught the pointer
    this.gain = this.gain * 0.7 + ratio * 0.3;
  }
}

const sameShape = (a: Seen, b: Seen) => Math.abs(a.w / a.h - b.w / b.h) <= 0.02;
