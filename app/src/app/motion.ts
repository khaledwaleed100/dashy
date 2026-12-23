export function reducedMotion(mq: (q: string) => Pick<MediaQueryList, 'matches'> = (q) => matchMedia(q)): boolean {
  try { return mq('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}
