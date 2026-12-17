import { Component, computed, signal } from '@angular/core';
import { Connection } from './connection';
import { bytes, pct, rate } from './format';
import { Gauge } from './gauge';
import { parsePairing } from './pairing';
import { canScan, scanPairing } from './scan';
import { Spark } from './spark';

const KEY = 'pairing';

@Component({
  selector: 'app-root',
  imports: [Gauge, Spark],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly conn = new Connection();
  protected readonly paired = signal(false);
  protected readonly error = signal('');
  protected readonly canScan = canScan();
  protected readonly bytes = bytes;
  protected readonly rate = rate;
  protected readonly pct = pct;
  protected readonly cpuHist = computed(() => this.conn.history().map((s) => s.cpu.load));
  protected readonly gpuHist = computed(() => this.conn.history().map((s) => s.gpu?.load ?? 0));
  protected readonly rxHist = computed(() => this.conn.history().map((s) => s.net.rx));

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

  protected maxRx = (v: number[]) => Math.max(1024, ...v);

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
