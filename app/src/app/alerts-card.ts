import { Component, DestroyRef, computed, effect, inject, signal, untracked, linkedSignal } from '@angular/core';
import { CpuTempGuide } from './cpu-temp-guide';
import type { AlertSettings } from './protocol';
import { Session } from './session';
import { Watch, onResume } from './watch';
import { isAway, has, lacks } from './features';

type Laptop = { settings: AlertSettings; cpuTemp: boolean; gpuTemp: boolean; normal: string[] };
type Kind = keyof AlertSettings;
type Limited = 'hot' | 'low' | 'charged';
type Row = { kind: Kind; label: string; limit?: { kind: Limited; min: number; max: number; unit: string; text: (v: string) => string } };

const ROWS: Row[] = [
  { kind: 'hot', label: 'Too hot', limit: { kind: 'hot', min: 70, max: 105, unit: ' °C', text: (v) => `At ${v} or more` } },
  { kind: 'low', label: 'Battery low', limit: { kind: 'low', min: 5, max: 50, unit: '%', text: (v) => `At ${v} or less` } },
  { kind: 'charged', label: 'Charging finished', limit: { kind: 'charged', min: 60, max: 100, unit: '%', text: (v) => `At ${v}` } },
  { kind: 'power', label: 'Sleep or shutdown' },
  { kind: 'hidden', label: 'An app with no window uses a lot' },
];

@Component({
  selector: 'app-alerts-card',
  imports: [CpuTempGuide],
  template: `
    <section class="glass group">
      <h2>Alerts</h2>
      @if (!watch.supported) {
        <p class="hint">Alerts work in the Android app.</p>
      } @else {
        <button class="switch" role="switch" [attr.aria-checked]="watch.on()" [disabled]="!watch.status() || watch.busy() || (old() && !watch.on())" (click)="toggle()">
          <span>Stay connected in the background</span><i class="knob" aria-hidden="true"></i>
        </button>
        <p class="hint">For alerts, files, links and Ring my phone when Rabtix is not open.</p>
        <div class="warns" role="status">
          @if (watch.problem()) { <p class="warn">{{ watch.problem() }}</p> }
          @if (watch.on() && (watch.settling() || watch.status()?.state === 'connecting')) { <p class="hint">Connecting to your laptop…</p> }
          @if (!watch.settling() && watch.status(); as s) {
            @if (s.state === 'stopped') {
              <p class="warn">Alerts have stopped.</p>
              <button class="btn ghost small rip" [disabled]="watch.busy()" (click)="watch.enable()">Start again</button>
            }
            @if (s.state === 'refused') { <p class="warn">Your laptop didn't accept this phone. If you made a new code, scan it again.</p> }
            @if (old() || s.state === 'old-laptop') { <p class="warn">Update Rabtix on your laptop to use alerts.</p> }
            @if (s.state === 'unreachable') { <p class="warn">Your phone can't reach the laptop. Alerts resume when both are on the same Wi-Fi.</p> }
            @if (watch.on() && !s.notifications) { <p class="warn">Notifications are blocked, so alerts can't show.</p> }
            @if (!s.notifications && (watch.on() || watch.problem())) {
              <button class="btn ghost small rip" (click)="watch.openNotificationSettings()">Open notification settings</button>
            }
            @if (watch.on() && !s.batteryUnrestricted) {
              <p class="warn">Battery saving may stop alerts. Let Rabtix run in the background.</p>
              <button class="btn ghost small rip" (click)="watch.openBatterySettings()">Open battery setting</button>
            }
          }
        </div>

        @if (laptop(); as l) {
          <h2 class="sub">What to tell you about</h2>
          <p class="hint">The same for every paired phone.</p>
          @for (row of rows; track row.kind) {
            @if (l.settings[row.kind]; as setting) {
            <div class="kind">
              <button class="switch" role="switch" [attr.aria-checked]="setting.on" (click)="flip(row.kind)">
                <span>{{ row.label }}</span><i class="knob" aria-hidden="true"></i>
              </button>
              @if (row.limit; as r) {
                @if (setting.on) {
                  <label class="slider"><span>{{ r.text(shown(l, r.kind) + r.unit) }}</span>
                    <input type="range" [attr.aria-label]="row.label + ' limit'" [attr.aria-valuetext]="shown(l, r.kind) + r.unit"
                      [min]="r.min" [max]="r.max" step="1" [value]="shown(l, r.kind)" [style.--p]="((shown(l, r.kind) - r.min) / (r.max - r.min)) * 100"
                      (input)="drag(r.kind, $event)" (change)="release(r.kind, $event)" />
                  </label>
                }
              }
              @if (row.kind === 'hot') {
                <div class="temps">
                  <p class="hint">{{ watched(l) }}</p>
                  @if (!l.cpuTemp && conn.stats()?.cpu?.temp == null) {
                    <button class="btn ghost small rip" (click)="guide.set(true)">Set up CPU temperature</button>
                  }
                </div>
              }
            </div>
            }
          }
          @if (l.normal.length) {
            <div class="kind">
              <p class="hint">Marked as normal: no alerts about these.</p>
              @for (name of l.normal; track name) {
                <div class="ok"><span>{{ name }}</span><button class="btn ghost small rip" [attr.aria-label]="'Alert me about ' + name + ' again'" (click)="forget(name)">Undo</button></div>
              }
            </div>
          }
          @if (watch.on() && watch.status()?.state !== 'stopped') {
            <button class="btn ghost rip" (click)="test()">Test alert</button>
            <p class="hint" role="status">{{ tested() }}</p>
          }
        } @else if (away()) {
          <p class="hint">The laptop's alert settings can be changed at home only.</p>
        } @else if (old()) {
          @if (!watch.status()) { <p class="warn">Update Rabtix on your laptop to use alerts.</p> }
        } @else if (session.conn.state() !== 'online') {
          <p class="hint">Can't reach your laptop. Its alert settings show once it's back.</p>
        } @else if (failed()) {
          <p class="hint">Couldn't read the laptop's alert settings.</p>
          <button class="btn ghost small rip" (click)="read()">Try again</button>
        }
      }
    </section>
    <app-cpu-temp-guide [(open)]="guide" (openChange)="$event || read()" />`,
  styles: `
    :host { display: block; }
    .hint, .warn { margin: 0; }
    .warn { font-size: 14px; color: var(--text); border-left: 3px solid var(--hot); padding-left: var(--s3); }
    .warns { display: grid; gap: var(--s2); &:empty { margin-top: calc(var(--s2) * -1); } } /* stays rendered, or it isn't announced */
    .sub { margin-top: var(--s3); }
    .kind { display: grid; border-top: 1px solid var(--line); padding-top: var(--s1); }
    .slider { gap: 0; }
    .ok { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); span { overflow-wrap: anywhere; } }`,
})
export class AlertsCard {
  protected readonly session = inject(Session);
  protected readonly watch = inject(Watch);
  protected readonly conn = this.session.conn;
  protected readonly guide = signal(false);
  protected readonly rows = ROWS;
  protected readonly laptop = signal<Laptop | null>(null);
  protected readonly failed = signal(false);
  // what became of the test alert; gone once the connection to the laptop changes
  protected readonly tested = linkedSignal({ source: () => this.watch.status()?.state, computation: () => '' });
  private readonly dragged = signal<Partial<Record<Limited, number>>>({});
  protected readonly away = computed(() => this.conn.state() === 'online' && isAway(this.conn));
  protected readonly old = computed(() => this.conn.state() === 'online' && lacks(this.conn, 'alerts'));
  private readonly ready = computed(() => this.conn.state() === 'online' && has(this.conn, 'alerts'));

  private generation = 0; // a reply for an earlier laptop or connection is dropped
  private lastSet = 0;
  private recheck: ReturnType<typeof setTimeout> | null = null;
  private connectingSince: number | null = null;

  constructor() {
    if (this.watch.supported) {
      void this.watch.refresh();
      effect(() => {
        this.session.pairingId();
        this.ready();
        untracked(() => {
          this.generation++;
          this.laptop.set(null);
          this.failed.set(false);
          this.tested.set('');
          this.dragged.set({});
          void this.read();
        });
      });
      // the service may take two minutes to give up on 'connecting': keep looking for three
      effect(() => {
        const s = this.watch.status();
        const settling = this.watch.settling();
        untracked(() => {
          this.clearRecheck();
          if (s?.state !== 'connecting' || settling) this.connectingSince = null;
          else if (Date.now() - (this.connectingSince ??= Date.now()) < 180_000) this.recheck = setTimeout(() => void this.watch.refresh(), 3000);
        });
      });
      const stop = onResume(() => { this.connectingSince = null; void this.watch.refresh(); void this.read(); });
      // "Off" in the notification shade doesn't take the app from the front
      const look = setInterval(() => { if (this.watch.on() && document.visibilityState === 'visible') void this.watch.refresh(); }, 10_000);
      inject(DestroyRef).onDestroy(() => { stop(); clearInterval(look); this.clearRecheck(); this.watch.quiet(); });
    }
  }

  private clearRecheck(): void { if (this.recheck !== null) clearTimeout(this.recheck); this.recheck = null; }

  protected async read(): Promise<void> {
    if (!this.ready()) return;
    const mine = this.generation;
    this.failed.set(false);
    try {
      const r = (await this.conn.send('alerts.get')) as Partial<Laptop> | null;
      if (mine !== this.generation) return;
      if (!r?.settings?.hot) throw new Error('unusable');
      this.laptop.set({ settings: r.settings, cpuTemp: r.cpuTemp === true, gpuTemp: r.gpuTemp === true,
        normal: Array.isArray(r.normal) ? r.normal.filter((n): n is string => typeof n === 'string') : [] });
    } catch {
      if (mine === this.generation && !this.laptop()) this.failed.set(true);
    }
  }

  protected toggle(): Promise<void> {
    this.tested.set('');
    return this.watch.on() ? this.watch.disable() : this.watch.enable();
  }

  protected flip(kind: Kind): void {
    const l = this.laptop();
    if (l) void this.set(kind, { on: !l.settings[kind]?.on });
  }

  protected async forget(name: string): Promise<void> {
    if ((await this.session.run('tasks.normal', { name, on: false })).ok) await this.read();
  }

  protected shown(l: Laptop, kind: Limited): number { return this.dragged()[kind] ?? l.settings[kind].limit; }

  protected drag(kind: Limited, e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    this.dragged.update((d) => ({ ...d, [kind]: v }));
  }

  // only the final value: every change of a limit restarts the laptop's timing for that alert
  protected async release(kind: Limited, e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    this.drag(kind, e);
    await this.set(kind, { limit: this.dragged()[kind]! });
    // The binding may not have changed (refused, or back to the old value), so put the thumb where the laptop is.
    const l = this.laptop();
    if (l && this.dragged()[kind] === undefined) input.value = String(l.settings[kind].limit);
  }

  private async set(kind: Kind, patch: { on?: boolean; limit?: number }): Promise<void> {
    const mine = this.generation, n = ++this.lastSet;
    try {
      const r = (await this.conn.send('alerts.set', { alerts: { [kind]: patch } })) as AlertSettings | null;
      if (mine !== this.generation || n !== this.lastSet) return;
      if (r?.hot) this.laptop.update((l) => l && { ...l, settings: r });
      this.dragged.set({});
    } catch (e) {
      if (mine !== this.generation) return;
      this.session.say((e as Error).message, true);
      this.dragged.set({});
      void this.read();
    }
  }

  protected async test(): Promise<void> {
    const mine = this.generation;
    this.tested.set('');
    try {
      await this.conn.send('alerts.test');
      await this.watch.refresh();
      if (mine === this.generation) this.tested.set(this.arrival());
    } catch (e) {
      if (mine === this.generation) this.session.say((e as Error).message, true);
    }
  }

  private arrival(): string {
    const s = this.watch.status();
    if (s?.state === 'unreachable') return "It may arrive late: this phone can't reach the laptop.";
    if (s?.state === 'old-laptop') return "It can't arrive: update Rabtix on your laptop.";
    if (s?.state !== 'watching') return "It can't arrive yet: this phone is still connecting to your laptop.";
    return s.notifications ? 'Sent. It should appear in a few seconds.' : "It can't show: notifications are blocked.";
  }

  protected watched(l: Laptop): string {
    // the laptop's recorder lags by up to 15 s behind a temperature that has just started being read
    const cpu = l.cpuTemp || typeof this.conn.stats()?.cpu?.temp === 'number';
    if (cpu && l.gpuTemp) return 'Watching processor and graphics card.';
    if (l.gpuTemp) return "Watching graphics card only. The processor's temperature can't be read.";
    if (cpu) return "Watching processor only. The graphics card's temperature can't be read.";
    return 'No temperature available: run LibreHardwareMonitor.';
  }
}
