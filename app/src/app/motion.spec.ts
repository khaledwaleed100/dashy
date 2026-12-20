import { describe, it, expect, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import type { ViewTransitionInfo } from '@angular/router';
import { Zoom, navDirection, onTransition, reducedMotion, zoomName } from './motion';

type Snap = { routeConfig: { path: string } | null; firstChild: Snap | null };
const snap = (...paths: string[]): Snap =>
  paths.reduceRight<Snap | null>((child, path) => ({ routeConfig: { path }, firstChild: child }), null) ?? { routeConfig: null, firstChild: null };
const root = (...paths: string[]): Snap => ({ routeConfig: null, firstChild: paths.length ? snap(...paths) : null });

function fakeInfo(to: Snap) {
  let finish!: () => void;
  const finished = new Promise<void>((r) => (finish = r));
  const skipTransition = vi.fn();
  const info = { transition: { skipTransition, finished }, from: root(), to } as unknown as ViewTransitionInfo;
  return { info, skipTransition, finish: () => { finish(); return finished; } };
}

describe('motion', () => {
  it('names only the card that was tapped', () => {
    expect(zoomName('media', 'media')).toBe('zoom');
    expect(zoomName('youtube', 'media')).toBeNull();
    expect(zoomName('media', null)).toBeNull();
  });

  it('slides forward when moving right in the dock', () => {
    expect(navDirection(1, 3)).toBe('fwd');
    expect(navDirection(3, 0)).toBe('back');
    expect(navDirection(2, 2)).toBe('none');
  });

  it('skips page transitions under reduced motion', () => {
    const on = fakeInfo(root('media'));
    TestBed.runInInjectionContext(() => onTransition(on.info, true));
    expect(on.skipTransition).toHaveBeenCalled();

    const off = fakeInfo(root('media'));
    TestBed.runInInjectionContext(() => onTransition(off.info, false));
    expect(off.skipTransition).not.toHaveBeenCalled();
  });

  it('clears the card zoom once the page change back to Home finishes', async () => {
    const zoom = TestBed.inject(Zoom);
    zoom.from.set('media');
    const toMedia = fakeInfo(root('media'));
    TestBed.runInInjectionContext(() => onTransition(toMedia.info, false));
    await toMedia.finish();
    expect(zoom.from()).toBe('media');

    const toHome = fakeInfo(root('home'));
    TestBed.runInInjectionContext(() => onTransition(toHome.info, false));
    expect(zoom.from()).toBe('media'); // still needed while the zoom runs
    await toHome.finish();
    expect(zoom.from()).toBeNull();
  });

  it('detects reduced motion', () => {
    expect(reducedMotion(() => ({ matches: true }) as MediaQueryList)).toBe(true);
    expect(reducedMotion(() => ({ matches: false }) as MediaQueryList)).toBe(false);
  });
});
