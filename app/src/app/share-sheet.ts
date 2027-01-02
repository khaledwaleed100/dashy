import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { EXTRAS_PLUGIN, type SharedItem } from './native/extras';
import { openOnLaptop, webLink } from './send-link';
import { Session } from './session';
import { Sheet } from './sheet';
import { HOME_ONLY_FILES, OLD_LAPTOP, Transfers } from './transfers';
import { onResume } from './watch';
import { isAway, lacks } from './features';

export const CONNECT_WAIT = 15_000;

/** What was shared to Rabtix from another app. Kept until it can go to the laptop. */
@Component({
  selector: 'app-share-sheet',
  imports: [Sheet],
  template: `
    <app-sheet title="Shared to Rabtix" [open]="open()" (openChange)="$event || close()">
      @if (item(); as it) {
        @if (it.kind === 'files') { <p dir="auto">{{ names() }}</p> }
        @else if (it.kind === 'link') { <p class="what" dir="ltr">{{ url() ?? it.url }}</p> }
        @else { <p class="what text" dir="auto">{{ it.text }}</p> }
        @if (!session.paired()) {
          <p role="status">Pair with your laptop first.</p>
        } @else if (!online()) {
          <p role="status">Connecting to {{ session.laptopName() }}…</p>
          @if (slow()) { <button class="btn" type="button" (click)="retry()">Try again</button> }
          <button class="btn ghost" type="button" (click)="drop()">Cancel</button>
        } @else if (url()) {
          <button class="btn" type="button" [disabled]="busy()" (click)="openThere()">Open on laptop</button>
          <button class="btn ghost" type="button" [disabled]="busy()" (click)="toClipboard()">Copy to laptop</button>
        } @else if (failed()) {
          <button class="btn" type="button" [disabled]="busy()" (click)="toClipboard()">Try again</button>
          <button class="btn ghost" type="button" (click)="drop()">Cancel</button>
        } @else {
          <p role="status">Sending…</p>
        }
      }
    </app-sheet>`,
  styles: `
    p { margin: 0 0 var(--s3); overflow-wrap: anywhere; }
    .text { white-space: pre-wrap; max-height: 8em; overflow: auto; }
    .btn { margin-top: var(--s2); }`,
})
export class ShareSheet {
  protected readonly session = inject(Session);
  private readonly extras = inject(EXTRAS_PLUGIN);
  private readonly transfers = inject(Transfers);
  private readonly router = inject(Router);
  private readonly queue = signal<Exclude<SharedItem, { kind: 'sent' | 'program' }>[]>([]);
  protected readonly item = computed(() => this.queue()[0] ?? null);
  protected readonly online = computed(() => this.session.conn.state() === 'online');
  protected readonly url = computed(() => { const it = this.item(); return it?.kind === 'link' ? webLink(it.url) : null; });
  protected readonly names = computed(() => {
    const it = this.item();
    if (it?.kind !== 'files') return '';
    const more = it.files.length - 3;
    return it.files.slice(0, 3).map((f) => f.name).join(', ') + (more > 0 ? ` and ${more} more` : '');
  });
  private readonly hidden = signal(false); // closed while not paired: still kept
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly slow = signal(false);
  private readonly wait = signal(0); // counts Try again, to start the 15 s over
  protected readonly open = computed(() => {
    if (!this.item()) return false;
    if (!this.session.paired()) return !this.hidden();
    // files and plain text go by themselves: the sheet only shows while there is something to wait for or choose
    return !this.online() || !!this.url() || this.failed();
  });

  constructor() {
    const x = this.extras;
    const off = inject(DestroyRef);
    if (x) {
      const look = () => void this.look();
      const handle = x.addListener('shared', look);
      const stop = onResume(look);
      off.onDestroy(() => { stop(); void handle.then((h) => h.remove()); });
      look();
    }
    effect((onCleanup) => {
      this.wait();
      this.slow.set(false);
      if (!this.item() || !this.session.paired() || this.online()) return;
      const t = setTimeout(() => this.slow.set(true), CONNECT_WAIT);
      onCleanup(() => clearTimeout(t));
    });
    effect(() => {
      const it = this.item();
      if (!it || !this.session.paired() || !this.online() || this.url() || this.busy() || this.failed()) return;
      untracked(() => void (it.kind === 'files' ? this.files(it) : this.toClipboard()));
    });
  }

  private async look(): Promise<void> {
    try {
      const r = await this.extras!.shared();
      if (r.error) this.session.say(r.error, true);
      if (r.item?.kind === 'sent') void this.router.navigateByUrl('/clipboard'); // the card is there; the laptop sends it again
      else if (r.item?.kind === 'program') void this.router.navigate(['/tasks'], { queryParams: { program: r.item.name } });
      else if (r.item) { const item = r.item; this.hidden.set(false); this.queue.update((q) => [...q, item]); }
    } catch (e) { this.session.say((e as Error).message, true); }
  }

  protected retry(): void { this.wait.update((n) => n + 1); this.session.conn.retryNow(); }
  protected close(): void { if (this.session.paired()) this.drop(); else this.hidden.set(true); }
  protected drop(): void { this.failed.set(false); this.queue.update((q) => q.slice(1)); }

  private done(it: SharedItem): void { if (this.item() === it) this.drop(); }

  private async files(it: Extract<SharedItem, { kind: 'files' }>): Promise<void> {
    this.busy.set(true);
    if (isAway(this.session.conn)) this.session.say(HOME_ONLY_FILES, true);
    else if (lacks(this.session.conn, 'xfer')) this.session.say(OLD_LAPTOP, true);
    else {
      void this.router.navigateByUrl('/files');
      await this.transfers.send(it.files);
    }
    this.done(it);
    this.busy.set(false);
  }

  /** Text, or a link the owner chose to copy (also anything called a link that isn't a web link). */
  protected async toClipboard(): Promise<void> {
    const it = this.item();
    if (!it || it.kind === 'files' || this.busy()) return;
    this.busy.set(true);
    const { ok } = await this.session.run('clip.send', { kind: 'text', text: it.kind === 'link' ? it.url : it.text });
    if (ok) { this.session.say("On your laptop's clipboard."); this.done(it); }
    else this.failed.set(true);
    this.busy.set(false);
  }

  protected async openThere(): Promise<void> {
    const it = this.item(), url = this.url();
    if (!it || !url || this.busy()) return;
    this.busy.set(true);
    if (await openOnLaptop(this.session, url)) this.done(it);
    this.busy.set(false);
  }
}
