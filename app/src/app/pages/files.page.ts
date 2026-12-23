import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { formatBytes } from '../bytes';
import { PageHead } from '../page-head';
import { savedText } from '../save-file';
import { Session } from '../session';
import { MAX_SAVE, MAX_SEND, type Download, type Upload } from '../transfer-engine';
import { Transfers } from '../transfers';

type Entry = { name: string; size: number };
type Row = Entry & { dl: Download | undefined; orphan: boolean };

const POLL_MS = 5000;

@Component({
  selector: 'app-files-page',
  imports: [PageHead],
  template: `
    <app-page-head section="files" />
    <div class="body">
      <section class="glass card" aria-labelledby="send-h">
        <h2 id="send-h">Send to laptop</h2>
        <label class="btn pick" [class.off]="!online()">
          <input class="sr" type="file" multiple [disabled]="!online()" (change)="choose($event)" />
          <span>Choose files</span>
        </label>
        @if (!online()) { <p class="hint" role="status">Connect to your laptop to send files.</p> }
        @else if (!uploads().length) { <p class="hint">They arrive in Downloads\\Dashy on your laptop.</p> }
        @for (u of uploads(); track u.id) {
          <div class="row" [class.bad]="u.state === 'failed'">
            <div class="top"><b class="nm">{{ u.name }}</b><small>{{ fmt(u.size) }}</small></div>
            @if (u.state === 'queued' || u.state === 'sending' || u.state === 'waiting') {
              <div class="bar" role="progressbar" [attr.aria-label]="'Sending ' + u.name" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct(u.sent, u.size)"><u [style.width.%]="pct(u.sent, u.size)"></u></div>
            }
            <div class="act">
              <span class="st" [attr.role]="isFinal(u.state) ? 'status' : null">{{ upText(u) }}</span>
              @if (u.state === 'queued' || u.state === 'sending' || u.state === 'waiting') {
                <button class="btn ghost" type="button" [attr.aria-label]="'Cancel sending ' + u.name" (click)="transfers.cancel(u.id)">Cancel</button>
              } @else if (u.state === 'failed' && retryable(u)) {
                <button class="btn ghost" type="button" [attr.aria-label]="'Retry sending ' + u.name" (click)="transfers.retry(u.id)">Retry</button>
              }
            </div>
          </div>
        }
        @if (finished()) { <button class="btn ghost clear" type="button" (click)="transfers.clearFinished()">Clear finished</button> }
      </section>

      @if (supported()) {
        <section class="glass card" aria-labelledby="get-h">
          <h2 id="get-h">From your laptop</h2>
          @for (r of rows(); track r.name) {
            <div class="row" [class.bad]="r.dl?.state === 'failed'">
              <div class="top"><b class="nm">{{ r.name }}</b><small>{{ fmt(r.size) }}</small></div>
              @if (running(r.dl)) {
                <div class="bar" role="progressbar" [attr.aria-label]="'Getting ' + r.name" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct(r.dl!.got, r.dl!.size)"><u [style.width.%]="pct(r.dl!.got, r.dl!.size)"></u></div>
              }
              @if (r.size > max) { <small class="warn">Too big to save on the phone (200 MB limit).</small> }
              <div class="act">
                <span class="st" [attr.role]="r.dl && isFinal(r.dl.state) ? 'status' : null">{{ downText(r.dl) }}</span>
                @if (running(r.dl) || r.dl?.state === 'saving') {
                  <button class="btn ghost" type="button" [attr.aria-label]="'Cancel ' + r.name" (click)="transfers.cancelDownload(r.name)">Cancel</button>
                } @else if (r.dl?.state === 'ready') {
                  <button class="btn" type="button" [attr.aria-label]="'Save ' + r.name" (click)="save(r.name)">Save</button>
                  <button class="btn ghost" type="button" [attr.aria-label]="'Dismiss ' + r.name" (click)="transfers.cancelDownload(r.name)">Dismiss</button>
                } @else if (!r.orphan && r.dl?.state !== 'done') {
                  <button class="btn" type="button" [attr.aria-label]="(r.dl?.state === 'failed' ? 'Retry saving ' : r.dl?.state === 'cancelled' ? 'Download again ' : 'Save ') + r.name" [disabled]="r.size > max || !online()" (click)="get(r)">{{ r.dl?.state === 'failed' ? 'Retry' : r.dl?.state === 'cancelled' ? 'Download again' : 'Save' }}</button>
                }
              </div>
            </div>
          } @empty {
            <p class="hint" role="status">{{ loaded() ? emptyText : 'Reading your laptop…' }}</p>
          }
        </section>
      }
    </div>`,
  styles: `
    :host { display: block; }
    .body { display: grid; gap: var(--s3); } /* the page itself scrolls: an inner list ran under the bottom bar and a swipe on it could not move the page */
    .card { padding: var(--s3); display: grid; gap: var(--s2); }
    h2 { margin: 0; font: 600 18px Barlow, sans-serif; }
    .hint, small { color: var(--dim); font: 500 13px Barlow, sans-serif; margin: 0; }
    .warn { color: var(--text); }
    .pick { position: relative; min-height: var(--tap); display: grid; place-items: center; cursor: pointer;
      &.off { opacity: .5; cursor: default; }
      &:focus-within { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .sr { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: inherit; }
    .row { display: grid; gap: var(--s2); padding: var(--s2) 0; border-top: 1px solid var(--glass-border); }
    .top { display: flex; justify-content: space-between; gap: var(--s2); align-items: baseline; }
    .nm { min-width: 0; overflow-wrap: anywhere; word-break: break-word; font: 600 15px Barlow, sans-serif; }
    .top small { flex: none; }
    .bar { height: 8px; border-radius: 4px; background: var(--glass-strong); overflow: hidden;
      u { display: block; height: 100%; background: var(--mint); transition: width .3s; } }
    .act { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); flex-wrap: wrap; }
    .st { min-width: 0; overflow-wrap: anywhere; color: var(--dim); font: 500 14px Barlow, sans-serif; }
    .bad .st { color: var(--text); }
    .act .btn, .clear { min-height: var(--tap); min-width: var(--tap); padding: 0 var(--s3); font-size: 15px; }
    @media (prefers-reduced-motion: reduce) { .bar u { transition: none; } }`,
})
export class FilesPage {
  protected readonly transfers = inject(Transfers);
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly max = MAX_SAVE;
  protected readonly emptyText = 'Put files in Downloads\\Dashy\\To phone on your laptop';
  protected readonly fmt = formatBytes;
  protected readonly uploads = this.transfers.uploads;
  protected readonly online = computed(() => this.conn.state() === 'online');
  protected readonly list = signal<Entry[]>([]);
  protected readonly loaded = signal(false);
  protected readonly supported = signal(true); // false after a first failed file.list (an old agent), until one succeeds
  private readonly visible = signal(typeof document === 'undefined' || document.visibilityState !== 'hidden');

  protected readonly rows = computed<Row[]>(() => {
    const dls = this.transfers.downloads();
    const seen = new Set<string>();
    const listed = this.list().filter((e) => !seen.has(e.name) && !!seen.add(e.name)); // a repeated name keeps its first entry
    const rows: Row[] = listed.map((e) => ({ ...e, dl: dls.find((d) => d.name === e.name), orphan: false }));
    for (const d of dls) if (!seen.has(d.name)) { seen.add(d.name); rows.push({ name: d.name, size: d.size, dl: d, orphan: true }); } // no longer on the laptop
    return rows;
  });
  protected readonly finished = computed(() =>
    this.uploads().some((u) => u.state === 'done' || u.state === 'failed' || u.state === 'cancelled') ||
    this.transfers.downloads().some((d) => d.state === 'done' || d.state === 'failed' || d.state === 'cancelled'));

  constructor() {
    const onVis = () => this.visible.set(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVis));
    let pairing: string | null = null;
    effect(() => {
      const id = this.session.pairingId();
      untracked(() => {
        if (pairing !== null && id !== pairing) { this.list.set([]); this.loaded.set(false); this.supported.set(true); } // another laptop: its list is not this one's
        pairing = id;
      });
    });
    effect((onCleanup) => {
      if (!this.online() || !this.visible()) return;
      this.session.pairingId();
      let alive = true;
      let busy = false; // per run: an old run's slow poll can neither block this run nor write after it
      onCleanup(() => { alive = false; });
      const tick = () => { if (!busy) { busy = true; void this.refresh(() => alive).finally(() => { busy = false; }); } };
      tick();
      const id = setInterval(tick, POLL_MS);
      onCleanup(() => clearInterval(id));
    });
  }

  private async refresh(alive: () => boolean): Promise<void> {
    try {
      const r = await this.conn.send('file.list');
      if (!alive()) return;
      const files = Array.isArray(r) ? r : (r as { files?: unknown } | null)?.files;
      if (!Array.isArray(files)) throw new Error('odd'); // null / a non-list counts as a failed poll
      this.list.set(files.filter((f): f is Entry => !!f && typeof f.name === 'string' && typeof f.size === 'number'));
      this.loaded.set(true);
      this.supported.set(true);
    } catch {
      if (alive() && !this.loaded()) this.supported.set(false); // quiet: keep the old list once we have one
    }
  }

  protected choose(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ''; // so choosing the same file again fires change
    if (files.length) this.transfers.add(files);
  }

  protected isFinal(s: string): boolean { return s === 'done' || s === 'failed' || s === 'cancelled'; }
  protected retryable(u: Upload): boolean { return u.size > 0 && u.size <= MAX_SEND; } // the engine's retry is a silent no-op for those
  protected pct(a: number, b: number): number { return b > 0 ? Math.max(0, Math.min(100, Math.floor((a / b) * 100))) : 0; }
  protected running(d: Download | undefined): boolean { return !!d && (d.state === 'queued' || d.state === 'reading' || d.state === 'waiting'); }

  protected upText(u: Upload): string {
    switch (u.state) {
      case 'queued': return 'Waiting…';
      case 'sending': return `Sending… ${this.pct(u.sent, u.size)}%`;
      case 'waiting': return 'Waiting for the laptop…';
      case 'done': return `Saved as ${u.savedAs ?? u.name}`;
      case 'failed': return u.error ?? 'That did not work.';
      default: return 'Cancelled';
    }
  }
  protected downText(d: Download | undefined): string {
    switch (d?.state) {
      case 'queued': return 'Waiting…';
      case 'reading': return `Getting… ${this.pct(d.got, d.size)}%`;
      case 'waiting': return 'Waiting for the laptop…';
      case 'ready': return 'Ready to save';
      case 'saving': return 'Saving…';
      case 'done': return savedText(d.savedIn ?? '');
      case 'failed': return d.error ?? 'That did not work.';
      case 'cancelled': return 'Cancelled';
      default: return '';
    }
  }

  protected get(r: Row): void {
    if (this.running(r.dl) || r.size > MAX_SAVE) return; // a second tap while it runs does nothing
    this.transfers.download(r.name, r.size);
  }
  protected save(name: string): void { void this.transfers.saveDownload(name).catch(() => undefined); }
}
