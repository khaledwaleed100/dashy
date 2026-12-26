import { Component, DestroyRef, Injectable, computed, effect, inject, model, signal, untracked } from '@angular/core';
import type { LhmState, Stats } from './protocol';
import { Session } from './session';
import { Sheet } from './sheet';

const KEY = 'cpu-temp-guide-v1';
const DOWNLOAD = 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases';
const NO_ANSWER = 'The laptop took too long to respond.'; // an old program ignores a command it doesn't know
const ANSWERS: unknown[] = ['ok', 'off', 'locked', 'no-temp'] satisfies LhmState[];

/** Whether the owner hid the offer on Stats for good. */
@Injectable({ providedIn: 'root' })
export class CpuGuidePrefs {
  private readonly _hidden = signal(localStorage.getItem(KEY) === 'hidden');
  readonly hidden = this._hidden.asReadonly();

  hide(): void {
    this._hidden.set(true);
    try { localStorage.setItem(KEY, 'hidden'); } catch { /* full storage: hidden until the app restarts */ }
  }
}

@Component({
  selector: 'app-cpu-temp-guide',
  imports: [Sheet],
  template: `
    <app-sheet [(open)]="open" title="Set up CPU temperature">
      @if (open()) {
        @switch (view()) {
          @case ('working') {
            <p class="done" role="status">CPU temperature is working</p>
            <button class="btn" (click)="open.set(false)">Done</button>
          }
          @case ('checking') { <p role="status">Checking your laptop…</p> }
          @case ('offline') { <p role="status">Can't reach your laptop. This carries on once it's back.</p> }
          @case ('old') { <p role="status">Update Rabtix on your laptop.</p> }
          @case ('error') { <p role="status">Couldn't check your laptop. Trying again…</p> }
          @case ('off') {
            <p>Your laptop needs a free program called LibreHardwareMonitor.</p>
            <ol>
              <li>Download it on your laptop and unpack the zip.
                <button class="btn ghost" [disabled]="copying()" (click)="copy()">Copy the link to my laptop</button>
                <span class="url">{{ url }}</span>
                If Windows asks for .NET Desktop Runtime 10 (x64), install it.</li>
              <li>Right-click LibreHardwareMonitor and choose Run as administrator.</li>
              <li>Choose Options → Remote Web Server → Run.</li>
            </ol>
            <p>If it is already running, set its address to 127.0.0.1 or all, under Options → Remote Web Server in LibreHardwareMonitor.</p>
          }
          @case ('locked') {
            <p>LibreHardwareMonitor is asking for a password.</p>
            <ol><li>In its Options → Remote Web Server settings, switch Authentication off.</li></ol>
          }
          @case ('no-temp') {
            <p>LibreHardwareMonitor is running, but gives no processor temperature.</p>
            <ol>
              <li>Close it, including its icon near the clock.</li>
              <li>Right-click it and choose Run as administrator.</li>
              <li>If it offers to install the PawnIO driver, accept.</li>
            </ol>
          }
        }
        @if (steps()) {
          <p class="hint">So it starts by itself, turn on these in Options: Run On Windows Startup, Start Minimized and Minimize To Tray.</p>
          <p class="hint">Other devices on your network can open its web page if your laptop's firewall allows it.</p>
          <p class="hint">This screen checks again by itself.</p>
        }
        @if (view() !== 'working' && !prefs.hidden()) {
          <button class="link" (click)="hide()">Don't show this on Stats again</button>
        }
      }
    </app-sheet>`,
  styles: `
    p { margin: 0 0 var(--s3); }
    ol { margin: 0 0 var(--s3); padding-left: var(--s5); display: grid; gap: var(--s3); }
    .btn { margin: var(--s2) 0; }
    .url { display: block; font-size: 13px; color: var(--dim); overflow-wrap: anywhere; margin-bottom: var(--s2); }
    .done { font-weight: 600; font-size: 18px; color: var(--mint-text); }
    .hint { margin: 0 0 var(--s3); }
    .link { display: block; width: 100%; }`,
})
export class CpuTempGuide {
  readonly open = model(false);
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly prefs = inject(CpuGuidePrefs);
  protected readonly url = DOWNLOAD;
  protected readonly copying = signal(false);
  private readonly lhm = signal<LhmState | null>(null);
  private readonly problem = signal<'old' | 'error' | null>(null);
  private readonly online = computed(() => this.conn.state() === 'online');

  private readonly stale = signal<Stats | null>(null); // left over from before the link was lost
  private readonly reading = computed(() => { const s = this.conn.stats(); return s !== this.stale() && typeof s?.cpu.temp === 'number'; });

  protected readonly view = computed(() => {
    if (!this.online()) return 'offline';
    if (this.lhm() === 'ok' || this.reading()) return 'working';
    return this.problem() === 'old' ? 'old' : this.lhm() ?? this.problem() ?? 'checking';
  });
  protected readonly steps = computed(() => ['off', 'locked', 'no-temp'].includes(this.view()));

  private timer: ReturnType<typeof setInterval> | null = null;
  private generation = 0; // a reply for an earlier opening or laptop is dropped
  private asking = false;
  private failures = 0;

  constructor() {
    effect(() => { if (!this.online()) untracked(() => this.stale.set(this.conn.stats())); });
    effect(() => {
      const watch = this.open() && this.online();
      this.session.pairingId();
      untracked(() => {
        this.stop();
        this.lhm.set(null);
        this.problem.set(null);
        this.failures = 0;
        if (!watch) return;
        void this.ask();
        this.timer = setInterval(() => void this.ask(), 5000);
      });
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  private stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.generation++;
    this.asking = false;
  }

  private async ask(): Promise<void> {
    if (this.asking || this.reading()) return; // the laptop's 'ok' alone may not last: keep checking until Stats has it
    const mine = this.generation;
    this.asking = true;
    try {
      const r = (await this.conn.send('sensors.get')) as { lhm?: unknown } | null;
      if (mine !== this.generation) return;
      if (!ANSWERS.includes(r?.lhm)) { this.failed('error'); return; }
      this.failures = 0;
      this.lhm.set(r!.lhm as LhmState);
      this.problem.set(null);
    } catch (e) {
      if (mine !== this.generation) return;
      this.failed((e as Error).message === NO_ANSWER ? 'old' : 'error');
    } finally {
      if (mine === this.generation) this.asking = false;
    }
  }

  // one bad check doesn't take away the steps being read
  private failed(problem: 'old' | 'error'): void {
    if (++this.failures < 2 && this.lhm()) return;
    this.lhm.set(null);
    this.problem.set(problem);
  }

  protected async copy(): Promise<void> {
    this.copying.set(true);
    try {
      await this.conn.send('clip.send', { kind: 'text', text: DOWNLOAD });
      this.session.say('Link copied. Paste it into your laptop’s browser (Ctrl+V).');
    } catch (e) {
      this.session.say((e as Error).message, true);
    } finally {
      this.copying.set(false);
    }
  }

  protected hide(): void {
    this.prefs.hide();
    this.open.set(false);
  }
}
