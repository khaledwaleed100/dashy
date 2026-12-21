/** A press held for `ms` calls onLongPress; a quick press calls onTap; moving more than 10 px (or a cancelled pointer) does neither. */
export function longPress(el: HTMLElement, onLongPress: () => void, onTap: () => void, ms = 500): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false, fired = false, x = 0, y = 0;
  const clear = () => { if (timer) clearTimeout(timer); timer = null; };
  const down = (e: PointerEvent) => {
    clear();
    active = true; fired = false; x = e.clientX; y = e.clientY;
    timer = setTimeout(() => { timer = null; if (active) { fired = true; onLongPress(); } }, ms);
  };
  const move = (e: PointerEvent) => {
    if (active && !fired && Math.hypot(e.clientX - x, e.clientY - y) > 10) { active = false; clear(); }
  };
  const up = () => {
    const tap = active && !fired;
    active = false; clear();
    if (tap) onTap();
  };
  const cancel = () => { active = false; clear(); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
  return () => {
    cancel();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', cancel);
  };
}
