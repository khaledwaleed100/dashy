/** Material-style press ripple on any .btn, tab button or link or .rip element, one global listener. */
const installed = new WeakSet<Document>();

export function installRipple(doc: Document): void {
  if (installed.has(doc)) return; // every App creation calls this; one listener per document
  installed.add(doc);
  doc.addEventListener('pointerdown', (e) => {
    const el = (e.target as Element | null)?.closest?.('.btn, .tabs button, .tabs a, .rip') as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2;
    const dot = doc.createElement('span');
    dot.className = 'ripple';
    dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    el.appendChild(dot);
    setTimeout(() => dot.remove(), 700);
  });
}
