import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { formatBytes } from './bytes';
import { Session } from './session';
import { Sheet } from './sheet';
import { Transfers } from './transfers';

/** "The laptop wants to send you files", on whichever page is open. */
@Component({
  selector: 'app-offer-sheet',
  imports: [Sheet],
  template: `
    <app-sheet [title]="title()" [open]="!!offer()" (openChange)="$event || close()">
      @if (offer(); as o) {
        <ul>
          @for (f of o.files; track $index) { <li><span dir="auto">{{ f.name }}</span><small>{{ fmt(f.size) }}</small></li> }
        </ul>
        @if (o.count > o.files.length) { <p>and {{ o.count - o.files.length }} more</p> }
        @if (o.enough) {
          <p>{{ fmt(o.total) }} in all. {{ fmt(transfers.free()) }} free on this phone.</p>
          <div class="acts">
            <button class="btn ghost" type="button" [disabled]="done()" (click)="answer(o.offerId, false)">Decline</button>
            <button class="btn" type="button" [disabled]="done()" (click)="answer(o.offerId, true)">Receive</button>
          </div>
          <p>{{ left() }} s left to answer</p>
        } @else {
          <p role="alert">Your phone doesn't have enough free space for that. It needs {{ fmt(o.total) }} and has {{ fmt(transfers.free()) }} free.</p>
        }
      }
    </app-sheet>`,
  styles: `
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; justify-content: space-between; gap: var(--s3); padding: var(--s2) 0; border-top: 1px solid var(--line); }
    li span { min-width: 0; overflow-wrap: anywhere; unicode-bidi: isolate; }
    small, p { color: var(--dim); font-size: 14px; }
    small { flex: none; }
    .acts { display: grid; grid-template-columns: 1fr 1fr; gap: var(--gap); }`,
})
export class OfferSheet {
  protected readonly transfers = inject(Transfers);
  private readonly session = inject(Session);
  protected readonly fmt = formatBytes;
  private readonly now = signal(Date.now());
  protected readonly left = computed(() => {
    const o = this.transfers.asking();
    return o ? Math.max(0, Math.ceil(((this.transfers.until.get(o.offerId) ?? 0) - this.now()) / 1000)) : 0;
  });
  protected readonly offer = computed(() => (this.left() > 0 ? this.transfers.asking() : null));
  protected readonly done = computed(() => this.transfers.answered().has(this.offer()?.offerId ?? ''));
  protected readonly title = computed(() => {
    const n = this.offer()?.count ?? 0;
    return `${this.session.laptopName()} wants to send you ${n === 1 ? 'a file' : `${n} files`}`;
  });

  constructor() {
    let id: ReturnType<typeof setInterval> | null = null;
    const stop = () => { if (id !== null) clearInterval(id); id = null; };
    effect(() => {
      this.now.set(Date.now()); // counted from when the offer was seen
      if (!this.transfers.asking()) stop();
      else id ??= setInterval(() => this.now.set(Date.now()), 1000);
    });
    inject(DestroyRef).onDestroy(stop);
  }

  protected answer(offerId: string, accept: boolean): void { void this.transfers.answer(offerId, accept); }

  // Closing is not an answer: the offer waits on the Files page.
  protected close(): void { const o = this.offer(); if (o) this.transfers.hide(o.offerId); }
}
