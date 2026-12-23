import { SystemBarType, SystemBars } from '@capacitor/core';

const TOP = 24; // nothing hides this near the top
const BACK = 8; // this much upwards brings the bar back

/** The phone's status bar leaves as you scroll down and returns as you scroll up, like the app's own header. */
export function installStatusBarHiding(
  doc: Document,
  plugin: Pick<typeof SystemBars, 'hide' | 'show'> = SystemBars,
  inset: () => string = () => {
    const probe = doc.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;height:var(--sat)';
    doc.body.append(probe);
    const height = `${probe.offsetHeight}px`;
    probe.remove();
    return height;
  },
): { show(): void } {
  const last = new WeakMap<object, number>();
  let hidden = false;
  const show = () => {
    if (!hidden) return;
    hidden = false;
    doc.documentElement.style.removeProperty('--sat');
    void plugin.show({ bar: SystemBarType.StatusBar });
  };
  const hide = () => {
    if (hidden) return;
    hidden = true;
    doc.documentElement.style.setProperty('--sat', inset()); // hiding zeroes the inset: hold it, or the page jumps and re-shows the bar
    void plugin.hide({ bar: SystemBarType.StatusBar });
  };
  doc.addEventListener('scroll', (e) => {
    const page = e.target === doc;
    const el = (page ? doc.scrollingElement ?? doc.documentElement : e.target) as HTMLElement;
    if (!page && !el.classList.contains('scroll-area')) return;
    const y = el.scrollTop;
    const before = last.get(el) ?? 0;
    if (y <= TOP || y < before - BACK) { last.set(el, y); show(); }
    else if (y > before) { last.set(el, y); hide(); }
  }, { capture: true, passive: true });
  return { show };
}
