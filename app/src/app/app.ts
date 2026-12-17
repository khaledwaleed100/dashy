import { Component, inject, signal } from '@angular/core';
import { Connection } from './connection';
import { parsePairing } from './pairing';
import { canScan, scanPairing } from './scan';

const KEY = 'pairing';

@Component({
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly conn = new Connection();
  protected readonly paired = signal(false);
  protected readonly error = signal('');
  protected readonly gb = (b: number) => (b / 1024 ** 3).toFixed(1);

  constructor() {
    const saved = parsePairing(localStorage.getItem(KEY) ?? '');
    if (saved) this.start(saved);
  }

  protected submit(text: string): void {
    const p = parsePairing(text.trim());
    if (!p) { this.error.set('That is not a valid pairing code.'); return; }
    localStorage.setItem(KEY, JSON.stringify(p));
    this.start(p);
  }

  protected readonly canScan = canScan();

  protected async scan(): Promise<void> {
    const p = await scanPairing();
    if (!p) { this.error.set('Could not read a pairing QR code.'); return; }
    localStorage.setItem(KEY, JSON.stringify(p));
    this.start(p);
  }

  protected unpair(): void {
    this.conn.disconnect();
    localStorage.removeItem(KEY);
    this.paired.set(false);
  }

  private start(p: { url: string; token: string }): void {
    this.error.set('');
    this.paired.set(true);
    this.conn.connect(p);
  }
}
