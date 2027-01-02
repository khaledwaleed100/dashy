import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { formatBytes } from '../bytes';
import { EXTRAS_PLUGIN } from '../native/extras';
import { FILES_PLUGIN, type PhoneTransfer, type Picked } from '../native/files';
import { PageHead } from '../page-head';
import { savedText } from '../save-file';
import { Session } from '../session';
import { MAX_SAVE, ToPhone, type Download } from '../to-phone';
import { HOME_ONLY_FILES, OLD_LAPTOP, Transfers, laptopRoom, type Room } from '../transfers';
import { isAway, lacks } from '../features';
import { pageVisible } from '../page-visible';

type Entry = { name: string; size: number };
type Row = Entry & { dl: Download | undefined; orphan: boolean };

const POLL_MS = 5000;
const RUNNING = ['connecting', 'asking', 'running', 'waiting'];

export function timeLeft(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))} s left`;
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min left` : `${Math.floor(min / 60)} h ${min % 60} min left`;
}

@Component({
  selector: 'app-files-page',
  imports: [PageHead],
  template: `
    <app-page-head section="files" />
    <div class="body">
      <section class="glass card" aria-labelledby="send-h">
        <h2 id="send-h">Send to laptop</h2>
        @if (!transfers.supported) {
          <p class="hint">Files work in the Rabtix app on your phone.</p>
        } @else if (away()) {
          <p class="hint" role="status">{{ homeOnly }}</p>
        } @else if (old()) {
          <p class="hint" role="status">{{ oldText }}</p>
        } @else {
          <button class="btn" type="button" [disabled]="!online() || busy()" (click)="choose()">Choose files</button>
          @if (extras) { <button class="btn ghost" type="button" [disabled]="!online() || busy()" (click)="scan()">Scan a document</button> }
          @if (!online()) { <p class="hint" role="status">Connect to your laptop to send files.</p> }
          @else if (room(); as r) { <p class="hint">They go to {{ where(r) }}, {{ fmt(r.free) }} free on {{ session.laptopName() }}.</p> }
          @for (o of transfers.waiting(); track o.offerId) {
            <button class="btn ghost" type="button" (click)="transfers.show(o.offerId)">Answer: {{ session.laptopName() }} wants to send {{ o.count === 1 ? 'a file' : o.count + ' files' }}</button>
          }
          @for (t of transfers.list(); track t.id) {
            <div class="row" [class.bad]="t.state === 'failed'">
              <div class="top"><b class="nm" dir="auto">{{ names(t) }}</b><small>{{ fmt(t.total) }}</small></div>
              @if (t.state === 'running' || t.state === 'waiting') {
                <div class="bar" role="progressbar" [attr.aria-label]="(t.dir === 'up' ? 'Sending ' : 'Receiving ') + names(t)" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct(t.done, t.total)"><u [style.width.%]="pct(t.done, t.total)"></u></div>
                <small>{{ speed(t) }}</small>
              }
              <div class="act">
                <span class="st" role="status">{{ stateText(t) }}</span>
                @if (active(t)) { <button class="btn ghost" type="button" [attr.aria-label]="'Cancel ' + names(t)" (click)="transfers.cancel(t.id)">Cancel</button> }
              </div>
            </div>
          }
          @if (cleared()) { <button class="btn ghost clear" type="button" (click)="transfers.clear()">Clear finished</button> }
          <p class="hint">Files from your laptop are saved in Download/Rabtix.</p>
        }
      </section>

      @if (listed()) {
        <section class="glass card" aria-labelledby="get-h">
          <h2 id="get-h">In the laptop's To phone folder</h2>
          @for (r of rows(); track r.name) {
            <div class="row" [class.bad]="r.dl?.state === 'failed'">
              <div class="top"><b class="nm" dir="auto">{{ r.name }}</b><small>{{ fmt(r.size) }}</small></div>
              @if (running(r.dl)) {
                <div class="bar" role="progressbar" [attr.aria-label]="'Getting ' + r.name" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct(r.dl!.got, r.dl!.size)"><u [style.width.%]="pct(r.dl!.got, r.dl!.size)"></u></div>
              }
              @if (r.size > max) { <small class="warn">Too big to save on the phone (200 MB limit).</small> }
              <div class="act">
                <span class="st" [attr.role]="r.dl && isFinal(r.dl.state) ? 'status' : null">{{ downText(r.dl) }}</span>
                @if (running(r.dl) || r.dl?.state === 'saving') {
                  <button class="btn ghost" type="button" [attr.aria-label]="'Cancel ' + r.name" (click)="toPhone.cancelDownload(r.name)">Cancel</button>
                } @else if (r.dl?.state === 'ready') {
                  <button class="btn" type="button" [attr.aria-label]="'Save ' + r.name" (click)="save(r.name)">Save</button>
                  <button class="btn ghost" type="button" [attr.aria-label]="'Dismiss ' + r.name" (click)="toPhone.cancelDownload(r.name)">Dismiss</button>
                } @else if (!r.orphan && r.dl?.state !== 'done') {
                  <button class="btn" type="button" [attr.aria-label]="(r.dl?.state === 'failed' ? 'Retry saving ' : r.dl?.state === 'cancelled' ? 'Download again ' : 'Save ') + r.name" [disabled]="r.size > max || !online()" (click)="get(r)">{{ r.dl?.state === 'failed' ? 'Retry' : r.dl?.state === 'cancelled' ? 'Download again' : 'Save' }}</button>
                }
              </div>
            </div>
          } @empty {
            <p class="hint" role="status">{{ loaded() ? emptyText : 'Reading your laptop…' }}</p>
          }
          @if (finished()) { <button class="btn ghost clear" type="button" (click)="toPhone.clearFinished()">Clear finished</button> }
        </section>
      }
    </div>`,
  styles: `
    :host { display: block; }
    .body { display: grid; gap: var(--s3); } /* the page itself scrolls: an inner list ran under the bottom bar and a swipe on it could not move the page */
    .card { padding: var(--s3); display: grid; gap: var(--s2); margin: 0; }
    h2 { margin: 0; font: 600 18px Barlow, sans-serif; }
    .hint, small { color: var(--dim); font: 500 13px Barlow, sans-serif; margin: 0; }
    .warn { color: var(--text); }
    .row { display: grid; gap: var(--s2); padding: var(--s2) 0; border-top: 1px solid var(--glass-border); }
    .top { display: flex; justify-content: space-between; gap: var(--s2); align-items: baseline; }
    .nm { min-width: 0; overflow-wrap: anywhere; word-break: break-word; unicode-bidi: isolate; font: 600 15px Barlow, sans-serif; }
    .top small { flex: none; }
    .bar { height: 8px; border-radius: 4px; background: var(--glass-strong); overflow: hidden;
      u { display: block; height: 100%; background: var(--mint); transition: width .3s; } }
    .act { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); flex-wrap: wrap; }
    .st { min-width: 0; overflow-wrap: anywhere; color: var(--dim); font: 500 14px Barlow, sans-serif; }
    .bad .st { color: var(--text); }
    .act .btn, .clear { width: auto; min-height: var(--tap); min-width: var(--tap); padding: 0 var(--s3); font-size: 15px; }
    @media (prefers-reduced-motion: reduce) { .bar u { transition: none; } }`,
})
export class FilesPage {
  protected readonly transfers = inject(Transfers);
  protected readonly toPhone = inject(ToPhone);
  protected readonly extras = inject(EXTRAS_PLUGIN);
  private readonly filesPlugin = inject(FILES_PLUGIN);
  protected readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly max = MAX_SAVE;
  protected readonly emptyText = 'Put files in Downloads\\Rabtix\\To phone on your laptop';
  protected readonly oldText = OLD_LAPTOP;
  protected readonly homeOnly = HOME_ONLY_FILES;
  protected readonly away = computed(() => this.online() && isAway(this.conn));
  protected readonly fmt = formatBytes;
  protected readonly online = computed(() => this.conn.state() === 'online');
  protected readonly old = computed(() => this.online() && lacks(this.conn, 'xfer'));
  protected readonly busy = signal(false);
  protected readonly room = signal<Room | null>(null);
  protected readonly list = signal<Entry[]>([]);
  protected readonly loaded = signal(false);
  protected readonly listed = signal(true); // false after a first failed file.list (an old agent), until one succeeds
  private readonly visible = pageVisible();
  private readonly ended = computed(() => this.transfers.list().filter((t) => !RUNNING.includes(t.state)).map((t) => t.id).join());
  protected readonly cleared = computed(() => !!this.ended());

  protected readonly rows = computed<Row[]>(() => {
    const dls = this.toPhone.downloads();
    const seen = new Set<string>();
    const listed = this.list().filter((e) => !seen.has(e.name) && !!seen.add(e.name)); // a repeated name keeps its first entry
    const rows: Row[] = listed.map((e) => ({ ...e, dl: dls.find((d) => d.name === e.name), orphan: false }));
    for (const d of dls) if (!seen.has(d.name)) { seen.add(d.name); rows.push({ name: d.name, size: d.size, dl: d, orphan: true }); } // no longer on the laptop
    return rows;
  });
  protected readonly finished = computed(() => this.toPhone.downloads().some((d) => this.isFinal(d.state)));

  constructor() {
    let pairing: string | null = null;
    effect(() => {
      const id = this.session.pairingId();
      untracked(() => {
        if (pairing !== null && id !== pairing) { this.list.set([]); this.loaded.set(false); this.listed.set(true); this.room.set(null); } // another laptop: its list is not this one's
        pairing = id;
      });
    });
    // free space: when the page opens and after each transfer
    effect(() => {
      this.ended();
      this.session.pairingId();
      if (!this.transfers.supported || !this.online() || this.away() || this.old() || !this.visible()) return;
      untracked(() => void laptopRoom(this.session).then((r) => this.room.set(r)));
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
      this.listed.set(true);
    } catch {
      if (alive() && !this.loaded()) this.listed.set(false); // quiet: keep the old list once we have one
    }
  }

  protected where(r: Room): string { return `${r.drive ? `${r.drive} drive, ` : ''}${r.folder}`; }

  protected choose(): void { void this.pickAndSend(async () => (await this.filesPlugin!.pick()).files); }
  protected scan(): void {
    void this.pickAndSend(async () => { const r = await this.extras!.scan(); return 'file' in r ? [r.file] : []; });
  }

  private async pickAndSend(pick: () => Promise<Picked[]>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.transfers.send(await pick()); }
    catch (e) { this.session.say((e as Error).message, true); }
    finally { this.busy.set(false); }
  }

  protected active(t: PhoneTransfer): boolean { return RUNNING.includes(t.state); }
  protected names(t: PhoneTransfer): string {
    const more = t.count - Math.min(t.files.length, 3);
    return t.files.slice(0, 3).map((f) => f.name).join(', ') + (more > 0 ? ` and ${more} more` : '');
  }
  protected speed(t: PhoneTransfer): string {
    return [`${this.pct(t.done, t.total)}%`, t.state === 'running' && t.rate !== null ? `${formatBytes(t.rate)}/s` : '', t.state === 'running' && t.left !== null ? timeLeft(t.left) : ''].filter(Boolean).join(' · ');
  }
  protected stateText(t: PhoneTransfer): string {
    const laptop = this.session.laptopName(), up = t.dir === 'up';
    switch (t.state) {
      case 'connecting': return `Connecting to ${laptop}…`;
      case 'asking': return up ? `Waiting for a yes on ${laptop}…` : 'Waiting for your answer…';
      case 'running': return up ? 'Sending…' : 'Receiving…';
      case 'waiting': return 'Waiting for Wi-Fi…';
      case 'done': return up ? `Sent to ${laptop}` : `Saved in ${t.where ?? 'Download/Rabtix'}`;
      case 'declined': return up ? `${laptop} said no.` : 'Declined';
      case 'cancelled': return 'Cancelled';
      case 'expired': return 'No answer in time.';
      default: return t.error || 'That did not work.';
    }
  }

  protected isFinal(s: string): boolean { return s === 'done' || s === 'failed' || s === 'cancelled'; }
  protected pct(a: number, b: number): number { return b > 0 ? Math.max(0, Math.min(100, Math.floor((a / b) * 100))) : 0; }
  protected running(d: Download | undefined): boolean { return !!d && (d.state === 'queued' || d.state === 'reading' || d.state === 'waiting'); }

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
    this.toPhone.download(r.name, r.size);
  }
  protected save(name: string): void { void this.toPhone.saveDownload(name).catch(() => undefined); }
}
