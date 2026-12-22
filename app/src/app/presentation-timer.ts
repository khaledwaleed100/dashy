import { Injectable, signal } from '@angular/core';

export function formatTimer(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Root service so the timer keeps running while you leave the Remote page. Wall-clock based, so a throttled background tab does not lose time. */
@Injectable({ providedIn: 'root' })
export class PresentationTimer {
  readonly elapsed = signal(0);
  readonly running = signal(false);
  private base = 0; // ms banked before the current run
  private startedAt = 0;
  private id: ReturnType<typeof setInterval> | null = null;

  start(): void {
    if (this.running()) return;
    this.startedAt = Date.now();
    this.running.set(true);
    this.id = setInterval(() => this.tick(), 250);
  }

  pause(): void {
    if (!this.running()) return;
    this.base += Date.now() - this.startedAt;
    this.stop();
    this.elapsed.set(Math.floor(this.base / 1000));
  }

  reset(): void {
    this.stop();
    this.base = 0;
    this.elapsed.set(0);
  }

  private stop(): void {
    if (this.id) clearInterval(this.id);
    this.id = null;
    this.running.set(false);
  }

  private tick(): void { this.elapsed.set(Math.floor((this.base + Date.now() - this.startedAt) / 1000)); }
}
