import { Injectable, signal } from '@angular/core';

/** Safety-relevant UI state that must outlive a page: the 10 s shutdown window and a running Boost. */
@Injectable({ providedIn: 'root' })
export class PowerState {
  readonly shutdownPending = signal(false);
  readonly boosting = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  startShutdownWindow(): void {
    this.shutdownPending.set(true);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.shutdownPending.set(false), 10_000);
  }

  clearShutdownWindow(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.shutdownPending.set(false);
  }
}
