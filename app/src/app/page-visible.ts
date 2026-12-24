import { DestroyRef, type Signal, inject, signal } from '@angular/core';

/** Calls back when the app is put away (false) or comes into view (true), for as long as the component lives. */
export function onPageVisible(then: (visible: boolean) => void): void {
  const tell = () => then(document.visibilityState !== 'hidden');
  document.addEventListener('visibilitychange', tell);
  inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', tell));
}

/** Whether the app is in view. */
export function pageVisible(): Signal<boolean> {
  const visible = signal(document.visibilityState !== 'hidden');
  onPageVisible((v) => visible.set(v));
  return visible;
}

/** Whether a CSS media query holds, kept up to date. */
export function mediaQuery(query: string): Signal<boolean> {
  const m = window.matchMedia?.(query), hit = signal(!!m?.matches), tell = () => hit.set(!!m?.matches);
  m?.addEventListener?.('change', tell);
  inject(DestroyRef).onDestroy(() => m?.removeEventListener?.('change', tell));
  return hit;
}
