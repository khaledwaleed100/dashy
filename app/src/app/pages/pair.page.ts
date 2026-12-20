import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { canScan, scanPairing } from '../scan';
import { Session } from '../session';

@Component({
  selector: 'app-pair-page',
  template: `
    <section class="pair">
      <div class="tile" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" /></svg></div>
      <h1>Dashy</h1>
      <p class="lead">See and control your Windows laptop from your phone.</p>
      <ol class="steps glass">
        <li><b>1</b><span>Start <em>Dashy</em> on your laptop</span></li>
        <li><b>2</b><span>A QR code opens in your browser</span></li>
        <li><b>3</b><span>Scan it with this phone</span></li>
      </ol>
      @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
      <div class="stack">
        @if (canScan) {
          <button class="btn" (click)="scan()">Scan QR code</button>
          <button class="link" (click)="manual.set(!manual())">{{ manual() ? 'Hide the code box' : 'Enter a code instead' }}</button>
        }
        @if (!canScan || manual()) {
          <textarea #code dir="ltr" rows="4" aria-label="Pairing code" placeholder='Paste the pairing code here'></textarea>
          <button class="btn" [class.ghost]="canScan" (click)="submit(code.value)">Connect</button>
        }
      </div>
    </section>`,
  styles: `
    :host { display: block; }
    h1 { margin: 0; font: 600 26px/1 Barlow, sans-serif; letter-spacing: -.01em; }
    /* Pairing / entry screen */
    .pair { padding-inline: var(--s4); max-width: 560px; margin-inline: auto; text-align: center; padding-top: calc(9dvh + env(safe-area-inset-top)); padding-bottom: var(--s6);
      .tile { width: 76px; height: 76px; margin: 0 auto var(--s4); display: grid; place-items: center; border-radius: 24px; background: var(--glass-strong); border: 1px solid var(--glass-border);
        box-shadow: 0 12px 40px -8px color-mix(in srgb, var(--mint) 50%, transparent), inset 0 1px 0 rgba(255, 255, 255, .18);
        -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); svg { width: 38px; height: 38px; fill: var(--mint); } }
      h1 { font-size: 36px; margin-bottom: var(--s2); }
      .lead { color: var(--dim); margin: 0 0 var(--s5); }
      .steps { list-style: none; margin: 0 0 var(--s5); padding: var(--s2) var(--s4); text-align: start;
        li { display: flex; align-items: center; gap: var(--s3); padding: var(--s3) 0; border-top: 1px solid var(--line); } li:first-child { border-top: 0; }
        b { flex: none; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; background: var(--glass-strong); border: 1px solid var(--glass-border); font-size: 13px; color: var(--mint); }
        em { font-style: normal; color: var(--mint-text); } }
      textarea { width: 100%; padding: var(--s4); background: var(--glass); color: var(--text); border: 1px solid var(--glass-border); border-radius: 18px; font: 400 14px/1.4 ui-monospace, monospace; resize: none;
        -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
        &:focus { outline: none; border-color: var(--mint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--mint) 18%, transparent); } }
      .stack { display: grid; gap: var(--s2); } }
    .err { color: var(--alert); margin: 0 0 var(--s3); }`,
})
export class PairPage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly error = this.session.error;
  protected readonly canScan = canScan();
  protected readonly manual = signal(false);

  protected submit(text: string): void {
    if (this.session.pairFromText(text)) void this.router.navigateByUrl('/home');
  }

  protected async scan(): Promise<void> {
    const p = await scanPairing();
    if (!p) { this.error.set('Could not read a pairing QR code.'); return; }
    this.session.pairWith(p);
    void this.router.navigateByUrl('/home');
  }
}
