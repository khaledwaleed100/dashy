import { signal } from '@angular/core';
import { createZoom, type Size, type View } from './zoom';

/** A picture under fingers: the pointer events of one element, and where the picture then is (zoom.ts has the maths). */
export class ZoomPane {
  readonly view = signal<View>({ scale: 1, x: 0, y: 0 });
  readonly size = signal<Size>({ w: 0, h: 0 });
  private readonly zoom = createZoom();
  private readonly fingers = new Set<number>();

  constructor(private readonly el: () => HTMLElement | undefined) {}

  /** A new picture: back to fit. */
  reset(content: Size): void { this.zoom.reset(this.room(), content); this.sync(); }
  /** The element changed size: the zoom and the centre stay. */
  measure(): void { this.zoom.setBox(this.room()); this.sync(); }
  /** Zoomed in: brings this point of the picture (0 to 1 each way) well into view. */
  reveal(x: number, y: number): void { if (!this.fingers.size) { this.zoom.reveal(x, y); this.sync(); } }

  down(e: PointerEvent): void {
    e.preventDefault();
    if (e.isPrimary && this.fingers.size > 0) this.drop(); // a primary touch means every tracked id is stale (a lost lift)
    this.fingers.add(e.pointerId);
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* not capturable: events still arrive over the picture */ }
    this.zoom.pointerDown(this.point(e));
    this.sync();
  }
  move(e: PointerEvent): void {
    if (!this.fingers.has(e.pointerId)) return;
    this.zoom.pointerMove(this.point(e));
    this.sync();
  }
  up(e: PointerEvent): void {
    if (!this.fingers.delete(e.pointerId)) return;
    this.zoom.pointerUp(this.point(e));
    this.sync();
  }
  cancel(e: PointerEvent): void { // never lostpointercapture: it also fires after every normal up
    if (this.fingers.delete(e.pointerId)) this.zoom.pointerCancel(this.point(e));
  }
  /** Forgets every finger. */
  drop(): void { this.fingers.clear(); this.zoom.clear(); }

  private room(): Size { const el = this.el(); return { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }; }
  private sync(): void { this.view.set(this.zoom.view()); this.size.set(this.zoom.fitted()); }
  private point(e: PointerEvent): { id: number; x: number; y: number; t: number } {
    const r = this.el()?.getBoundingClientRect();
    return { id: e.pointerId, x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0), t: e.timeStamp };
  }
}
