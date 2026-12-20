import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/** Adds `fade-top` / `fade-bottom` to a `.scroll-area` only while there is more to scroll that way. */
@Directive({ selector: '.scroll-area', host: { '(scroll)': 'update()' } })
export class ScrollFade {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      this.update();
      const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.update());
      ro?.observe(this.el);
      // items added or removed change scrollHeight without resizing the box itself
      const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => this.update());
      mo?.observe(this.el, { childList: true, subtree: true });
      this.destroyRef.onDestroy(() => { ro?.disconnect(); mo?.disconnect(); });
    });
  }

  update(): void {
    const { scrollTop, clientHeight, scrollHeight, classList } = this.el;
    classList.toggle('fade-top', scrollTop > 2);
    classList.toggle('fade-bottom', scrollTop + clientHeight < scrollHeight - 2);
  }
}
