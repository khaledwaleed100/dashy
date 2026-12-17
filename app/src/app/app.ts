import { Component, computed, signal } from '@angular/core';
import { Connection } from './connection';
import { bytes, pct, rate } from './format';
import { parsePairing } from './pairing';
import { Rings } from './rings';
import { canScan, scanPairing } from './scan';
import { statusOf } from './status';
import { Trace } from './trace';

const KEY = 'pairing';
export type Tab = 'dash' | 'media' | 'controls' | 'youtube';

@Component({
  selector: 'app-root',
  imports: [Rings, Trace],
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
  ];
  protected readonly canScan = canScan();
  protected readonly bytes = bytes;
  protected readonly rate = rate;
  protected readonly pct = pct;
  protected readonly status = computed(() => { const s = this.conn.stats(); return s ? statusOf(s) : null; });
  protected readonly cpuHist = computed(() => this.conn.history().map((s) => s.cpu.load));
  protected readonly gpuHist = computed(() => (this.conn.stats()?.gpu ? this.conn.history().map((s) => s.gpu?.load ?? 0) : null));
  protected readonly offline = computed(() => this.conn.state() === 'reconnecting');

  constructor() {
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
