import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { bytes } from './format';
import { HoldButton } from './hold-button';
import type { ProgramInfo } from './protocol';
import { Session } from './session';
import { Sheet } from './sheet';

const SIGNATURE = { valid: 'Signature is valid', invalid: 'Signature is not valid', unsigned: 'Not signed', unknown: "Signature couldn't be checked" };
const SCAN: Record<string, string> = {
  clean: 'Windows Defender found nothing in this file.',
  found: 'Windows Defender flagged this file. Open Windows Security on your laptop to see what it found.',
  missing: "Windows Defender isn't available on this laptop.",
  off: 'Windows Defender is turned off on this laptop.',
  unreadable: "Windows doesn't let Rabtix see this.",
  error: "The scan didn't finish.",
};

/** One program in detail. Only its name goes to the laptop, never a path. */
@Component({
  selector: 'app-program-sheet',
  imports: [Sheet, HoldButton],
  template: `
    <app-sheet [title]="name() ?? ''" [open]="!!name()" (openChange)="$event || closed.emit()">
      @if (info(); as p) {
        <div class="body">
          @if (p.odd) { <p class="warn">Uses a Windows name from an unusual place. It is worth a look.</p> }
          <p class="hint">{{ !p.running ? 'Not running now.' : p.window ? 'Has a window.' : 'No window.' }}@if (p.windows) { Part of Windows. }</p>
          <dl>
            <dt>Publisher</dt><dd>{{ p.publisher ?? 'Unknown' }} · {{ signature(p) }}</dd>
            <dt>Folder</dt><dd>{{ p.folder ?? "Windows doesn't let Rabtix see this." }}</dd>
            <dt>Starts with Windows</dt><dd>{{ p.startup === null ? 'Unknown' : p.startup ? 'Yes' : 'No' }}</dd>
          </dl>
          <table>
            <thead><tr><td></td><th scope="col">Now</th><th scope="col">Normal</th></tr></thead>
            <tbody>
              <tr><th scope="row">CPU</th><td>{{ percent(p.cpu) }}</td><td>{{ percent(p.normal?.cpu) }}</td></tr>
              <tr><th scope="row">Memory</th><td>{{ size(p.mem) }}</td><td>{{ size(p.normal?.mem) }}</td></tr>
              @if (p.gpu !== null) { <tr><th scope="row">Graphics</th><td>{{ percent(p.gpu) }}</td><td>{{ percent(p.normal?.gpu) }}</td></tr> }
            </tbody>
          </table>
          @if (!p.normal) { <p class="hint">Rabtix needs 3 days to learn what is normal for it.</p> }
          @if (p.running && p.cpu === null && p.mem === null) { <p class="hint">Windows doesn't let Rabtix measure this one, so it can't alert you about it.</p> }
          @if (p.running && p.odd) { <p class="hint">A real part of Windows has the same name, so Rabtix can't safely close only this one. Scan it first, then end it in Task Manager on your laptop.</p> }
          @else if (p.running && canEnd()) { <span class="ghostlike"><app-hold-button label="End task" (confirmed)="end()" /></span> }
          <button class="btn ghost rip" [disabled]="scanning()" (click)="scan()">{{ scanning() ? 'Scanning…' : 'Scan with Windows Defender' }}</button>
          <p class="hint" role="status">{{ scanned() }}</p>
          <button class="btn ghost rip" (click)="normal(!p.ignored)">{{ p.ignored ? 'Alert me about this again' : 'This is normal' }}</button>
          @if (p.ignored) { <p class="hint">No alerts about this program.</p> }
          <p class="hint">Rabtix isn't an antivirus: it only shows what is worth a look.</p>
        </div>
      } @else {
        <p class="hint" role="status">{{ failed() || 'Reading your laptop…' }}</p>
      }
    </app-sheet>`,
  styles: `
    .body { display: grid; gap: var(--s3); }
    p { margin: 0; }
    .warn { border-left: 3px solid var(--hot); padding-left: var(--s3); font-size: 14px; }
    dl { display: grid; gap: 2px; margin: 0; }
    dt { color: var(--dim); font-size: 13px; }
    dd { margin: 0 0 var(--s2); overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th, td { padding: var(--s1) 0; text-align: right; font-weight: 500; }
    th[scope=row] { text-align: left; }
    thead th { color: var(--dim); font-size: 13px; }
    tbody tr { border-top: 1px solid var(--line); }
    app-hold-button { --hold-fill: color-mix(in srgb, var(--text) 14%, transparent); }
    app-hold-button, .btn { min-height: var(--tap); }`,
})
export class ProgramSheet {
  readonly name = input.required<string | null>();
  readonly canEnd = input(false);
  readonly closed = output<void>();
  readonly ended = output<void>();
  private readonly session = inject(Session);
  protected readonly info = signal<ProgramInfo | null>(null);
  protected readonly failed = signal('');
  protected readonly scanning = signal(false);
  protected readonly scanned = signal('');

  constructor() {
    effect(() => {
      const name = this.name(), online = this.session.conn.state() === 'online';
      untracked(() => {
        if (name !== this.info()?.name) { this.info.set(null); this.failed.set(''); this.scanned.set(''); this.scanning.set(false); }
        if (name && online) void this.read(name);
      });
    });
  }

  private async read(name: string): Promise<void> {
    try {
      const r = (await this.session.conn.send('tasks.info', { name }, 45_000)) as ProgramInfo;
      if (this.name() === name && r?.signature) this.info.set(r);
    } catch (e) { if (this.name() === name) this.failed.set((e as Error).message); }
  }

  protected signature(p: ProgramInfo): string { return SIGNATURE[p.signature] ?? SIGNATURE.unknown; }
  protected percent(v: number | null | undefined): string { return typeof v === 'number' ? `${v}%` : '–'; }
  protected size(v: number | null | undefined): string { return typeof v === 'number' ? bytes(v) : '–'; }

  protected async end(): Promise<void> {
    const name = this.name()!;
    if (!(await this.session.run('tasks.end', { name })).ok) return;
    this.session.say(`Closed ${name}`);
    this.ended.emit();
    this.closed.emit();
  }

  protected async scan(): Promise<void> {
    const name = this.name()!;
    this.scanning.set(true);
    this.scanned.set('');
    const r = await this.session.run('tasks.scan', { name }, 150_000);
    if (this.name() !== name) return;
    this.scanning.set(false);
    if (r.ok) this.scanned.set(SCAN[(r.data as { result?: string })?.result ?? ''] ?? SCAN['error']);
  }

  protected async normal(on: boolean): Promise<void> {
    const name = this.name()!;
    if ((await this.session.run('tasks.normal', { name, on })).ok) await this.read(name);
  }
}
