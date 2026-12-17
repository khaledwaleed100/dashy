import { Component, computed, effect, signal } from '@angular/core';
import { ClipboardTab } from './clipboard-tab';
import { Connection } from './connection';
import { Fader } from './fader';
import { Player, type Transport } from './player';
import { YoutubeTab } from './youtube-tab';
import { installRipple } from './ripple';
import { THEMES, applyTheme, loadTheme, type ThemeId } from './themes';
import { HoldButton } from './hold-button';
import { throttle } from './throttle';
import { bytes, pct, rate } from './format';
import { parsePairing } from './pairing';
import { Rings } from './rings';
import { canScan, scanPairing } from './scan';
import { statusOf } from './status';
import { Trace } from './trace';

const KEY = 'pairing';
export type Tab = 'dash' | 'media' | 'controls' | 'youtube' | 'clipboard';

@Component({
  selector: 'app-root',
  imports: [Rings, Trace, Fader, HoldButton, Player, YoutubeTab, ClipboardTab],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly conn = new Connection();
  protected readonly paired = signal(false);
  protected readonly error = signal('');
  protected readonly tab = signal<Tab>('dash');
  protected readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'dash', label: 'Dashboard', icon: 'M4 13h6V4H4v9zm0 7h6v-5H4v5zm8 0h8v-9h-8v9zm0-16v5h8V4h-8z' },
    { id: 'media', label: 'Media', icon: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z' },
    { id: 'controls', label: 'Controls', icon: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z' },
    { id: 'youtube', label: 'YouTube', icon: 'M8 5v14l11-7L8 5z' },
    { id: 'clipboard', label: 'Clipboard', icon: 'M16 4h-1.18A3 3 0 0 0 12 2a3 3 0 0 0-2.82 2H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-4 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2z' },
  ];
  protected readonly canScan = canScan();
  protected readonly bytes = bytes;
  protected readonly rate = rate;
  protected readonly pct = pct;
  protected readonly status = computed(() => { const s = this.conn.stats(); return s ? statusOf(s) : null; });
  protected readonly cpuHist = computed(() => this.conn.history().map((s) => s.cpu.load));
  protected readonly gpuHist = computed(() => (this.conn.stats()?.gpu ? this.conn.history().map((s) => s.gpu?.load ?? 0) : null));

  protected readonly themeIds = Object.keys(THEMES) as ThemeId[];
  protected readonly themes = THEMES;
  protected readonly theme = signal<ThemeId>(loadTheme());
  protected readonly manual = signal(false);
  private readonly clock = signal(Date.now());
  // shown on every tab once the laptop has been unreachable for a few seconds
  protected readonly offline = computed(() => (this.conn.state() === 'reconnecting' || this.conn.state() === 'connecting') && this.clock() - this.conn.offlineSince() > 4000);
  protected readonly boosting = signal(false);
  protected readonly shutdownPending = signal(false);
  private shutdownTimer: ReturnType<typeof setTimeout> | null = null;
  protected readonly volume = signal(50);
  protected readonly muted = signal(false);
  protected readonly brightness = signal<number | null>(null);
  protected readonly notice = signal<{ text: string; bad: boolean } | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sendVolume = throttle((n: number) => this.run('volume.set', { level: n }), 100);
  private readonly sendBrightness = throttle((n: number) => this.run('brightness.set', { level: n }), 100);

  constructor() {
    applyTheme(this.theme());
    setInterval(() => this.clock.set(Date.now()), 1000);
    installRipple(document);
    // Read the real volume/brightness whenever we (re)connect or open the controls tab.
    effect(() => { if (this.conn.state() === 'online' && this.tab() === 'controls') void this.refresh(); });
    const saved = parsePairing(localStorage.getItem(KEY) ?? '');
    if (saved) this.start(saved);
  }

  protected submit(text: string): void {
    const p = parsePairing(text.trim());
    if (!p) { this.error.set('That is not a valid pairing code.'); return; }
    this.save(p);
  }

  protected async scan(): Promise<void> {
    const p = await scanPairing();
    if (!p) { this.error.set('Could not read a pairing QR code.'); return; }
    this.save(p);
  }

  protected setVolume(n: number): void { this.volume.set(n); this.sendVolume(n); }
  protected setBrightness(n: number): void { this.brightness.set(n); this.sendBrightness(n); }

  protected async toggleMute(): Promise<void> {
    const r = await this.run('mute.toggle');
    if (r.ok && typeof r.data === 'boolean') { this.muted.set(r.data); this.say(r.data ? 'Muted' : 'Sound on'); }
  }

  protected setTheme(id: ThemeId): void { this.theme.set(id); applyTheme(id); }

  protected pickSource(app: string): void { void this.run('media.pick', { app }); }

  protected media(cmd: Transport): void {
    navigator.vibrate?.(8);
    void this.run(cmd);
  }

  protected async boost(): Promise<void> {
    this.boosting.set(true);
    const r = await this.run('pc.boost', undefined, 45_000); // trimming every app's memory can take many seconds
    this.boosting.set(false);
    if (!r.ok) return;
    const freed = (r.data as { freed?: number } | null)?.freed ?? 0;
    this.say(freed >= 50 * 1024 ** 2 ? `Freed ${bytes(freed)} of memory` : 'Memory is already lean. Nothing much to free.');
  }

  // 10 s countdown on the laptop; the Cancel button covers exactly that window
  protected async shutdown(): Promise<void> {
    if (!(await this.run('pc.shutdown')).ok) return;
    this.say('Shutting down in 10 seconds');
    this.shutdownPending.set(true);
    if (this.shutdownTimer) clearTimeout(this.shutdownTimer);
    this.shutdownTimer = setTimeout(() => this.shutdownPending.set(false), 10_000);
  }

  protected async cancelShutdown(): Promise<void> {
    if (!(await this.run('pc.cancelShutdown')).ok) return;
    this.shutdownPending.set(false);
    this.say('Shutdown cancelled');
  }

  protected async confirmed(cmd: 'gpu.reset' | 'pc.sleep' | 'pc.lock', done: string): Promise<void> {
    if ((await this.run(cmd)).ok) this.say(done);
  }

  private async refresh(): Promise<void> {
    const r = await this.run('controls.get');
    if (!r.ok) return;
    const c = r.data as { volume: number; muted: boolean; brightness: number | null };
    this.volume.set(c.volume); this.muted.set(c.muted); this.brightness.set(c.brightness);
  }

  // Failures become a plain on-screen message; callers only see ok / data.
  private async run(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; data?: unknown }> {
    try {
      return { ok: true, data: await this.conn.send(cmd, args, timeoutMs) };
    } catch (e) {
      this.say((e as Error).message, true);
      return { ok: false };
    }
  }

  protected toast(e: { text: string; bad: boolean }): void { this.say(e.text, e.bad); }

  private say(text: string, bad = false): void {
    this.notice.set({ text, bad });
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), bad ? 6000 : 2800); // errors stay long enough to read
  }

  protected unpair(): void {
    this.conn.disconnect();
    localStorage.removeItem(KEY);
    this.paired.set(false);
  }

  private save(p: { url: string; token: string }): void {
    localStorage.setItem(KEY, JSON.stringify(p));
    this.start(p);
  }

  private start(p: { url: string; token: string }): void {
    this.error.set('');
    this.paired.set(true);
    this.conn.connect(p);
  }
}
