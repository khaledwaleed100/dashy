/** Call at once, then at most once per `ms`; the last value is never dropped. */
export function throttle<T>(fn: (v: T) => void, ms: number): (v: T) => void {
  let last = -Infinity, timer: ReturnType<typeof setTimeout> | null = null, latest: T;
  return (v) => {
    latest = v;
    const wait = last + ms - Date.now();
    if (wait <= 0) { last = Date.now(); fn(v); return; }
    timer ??= setTimeout(() => { timer = null; last = Date.now(); fn(latest); }, wait);
  };
}
