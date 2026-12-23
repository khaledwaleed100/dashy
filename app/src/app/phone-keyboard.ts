import { Injectable, computed, signal } from '@angular/core';

const MIN_RISE = 80; // px: the screen losing at least this much under a text field is the phone's keyboard
const FIELD = 'textarea, [contenteditable], input:not([type=range], [type=file], [type=checkbox], [type=radio], [type=button])';

/** Whether a keyboard covers the bottom of the screen: the phone's own, or the Touchpad's strip of keys. */
@Injectable({ providedIn: 'root' })
export class PhoneKeyboard {
  private readonly raised = signal(false);
  /** Set by the Touchpad while its strip is open: puts it away. */
  readonly strip = signal<(() => void) | null>(null);
  readonly open = computed(() => this.raised() || this.strip() !== null);
  private typing = false;
  private width = 0;
  private full = 0; // the height without a keyboard, for this width

  constructor() {
    document.addEventListener('focusin', (e) => this.focus(e.target));
    document.addEventListener('focusout', (e) => this.focus(e.relatedTarget));
    (window.visualViewport ?? window).addEventListener('resize', () => this.look());
    this.look();
  }

  close(): void {
    if (this.raised()) (document.activeElement as HTMLElement | null)?.blur();
    else this.strip()?.();
  }

  private focus(on: EventTarget | null): void {
    this.typing = on instanceof Element && on.matches(FIELD);
    this.look();
  }

  private look(): void {
    const vv = window.visualViewport;
    const height = vv ? vv.height * vv.scale : window.innerHeight;
    if (window.innerWidth !== this.width) { // turned: there may be a keyboard already
      this.width = window.innerWidth;
      this.full = this.typing ? Math.max(height, window.screen.height * 0.7) : height;
    }
    this.full = Math.max(this.full, height);
    this.raised.set(this.typing && this.full - height >= MIN_RISE);
  }
}
