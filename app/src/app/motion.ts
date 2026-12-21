import { Injectable, inject, signal, type WritableSignal } from '@angular/core';
import type { ActivatedRouteSnapshot, ViewTransitionInfo } from '@angular/router';
import type { SectionId } from './sections';

export function reducedMotion(mq: (q: string) => Pick<MediaQueryList, 'matches'> = (q) => matchMedia(q)): boolean {
  try { return mq('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Slide direction between two dock slots (Home = 0): right is forward. */
export function navDirection(from: number, to: number): 'fwd' | 'back' | 'none' {
  return to > from ? 'fwd' : to < from ? 'back' : 'none';
}

/** Which section's Home card was tapped, so that card and that page's header share one zooming view transition. */
@Injectable({ providedIn: 'root' })
export class Zoom {
  readonly from: WritableSignal<SectionId | null> = signal(null);
}

export function zoomName(id: SectionId, from: SectionId | null): string | null {
  return from !== null && id === from ? 'zoom' : null;
}

/** Where the page change comes from, read by the slide rules in styles.scss. */
export function setNav(dir: 'fwd' | 'back' | 'none'): void {
  document.documentElement.dataset['nav'] = dir;
}

function leafPath(s: Pick<ActivatedRouteSnapshot, 'routeConfig' | 'firstChild'> | null): string {
  let path = '';
  for (let n = s; n; n = n.firstChild) path = n.routeConfig?.path ?? path;
  return path;
}

/** Router hook: no page animation under reduced motion; once back on Home, the card zoom is spent. */
export function onTransition(info: ViewTransitionInfo, reduce = reducedMotion()): void {
  if (reduce) { info.transition.skipTransition(); return; }
  const zoom = inject(Zoom);
  const home = leafPath(info.to) === 'home';
  const done = () => {
    delete document.documentElement.dataset['nav'];
    if (home) zoom.from.set(null);
  };
  void info.transition.finished.then(done, done);
}
