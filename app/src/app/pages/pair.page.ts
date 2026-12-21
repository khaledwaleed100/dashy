import { Component, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PAIR_MESSAGES, PAIR_PROBE, type ProbeStep } from '../pair-probe';
import { parsePairing } from '../pairing';
import type { Pairing } from '../protocol';
import { PAIR_SCANNER } from '../scan';
import { Session } from '../session';

@Component({
  selector: 'app-pair-page',
  imports: [RouterLink],
  template: `
    @if (repair) { <a class="back" routerLink="/settings" aria-label="Back to Settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z" /></svg></a> }
    <section class="pair">
      <div class="tile" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" /></svg></div>
      <h1>Dashy</h1>
      <p class="lead">See and control your Windows laptop from your phone.</p>
      <div class="bar" aria-hidden="true"><i [class.on]="step() >= 1"></i><i [class.on]="step() >= 2"></i><i [class.on]="step() >= 3"></i></div>
      <div class="card glass">
        @if (step() === 2) {
          <h2>{{ titles[0] }}</h2>
          <p>Double-click <em>Start Dashy.bat</em>. A QR code opens in your browser.</p>
          <h2 class="next">{{ titles[1] }}</h2>
        } @else {
          <h2>{{ titles[2] }}</h2>
          <ul class="status" aria-live="polite">
            @if (probeStep() !== 'opening') { <li>Laptop found</li> }
            @if (probeStep() === 'checking') { <li>Checking the code</li> }
            @if (probeStep() === 'done') { <li class="ok">Connected ✓</li> }
            @if (probeStep() === 'opening' && !failure()) { <li>Looking for your laptop</li> }
          </ul>
          @if (failure(); as f) { <p class="err" role="alert">{{ messages[f] }}</p> }
        }
      </div>
      @if (step() === 2 && sessionError()) { <p class="err" role="alert">{{ sessionError() }}</p> }
      @if (step() === 2 && error()) { <p class="err" role="alert">{{ error() }}</p> }
      <div class="stack">
        @if (step() === 2) {
          @if (canScan) {
            <button class="btn" (click)="scan()">Scan QR code</button>
            <button class="link" (click)="manual.set(!manual())">{{ manual() ? 'Hide the code box' : "Can't scan? Paste the code instead" }}</button>
          }
          @if (!canScan || manual()) {
            <textarea #code dir="ltr" rows="4" aria-label="Pairing code" placeholder='Paste the pairing code here'></textarea>
            <button class="btn" [class.ghost]="canScan" (click)="submit(code.value)">Connect</button>
          }
        }
        @if (step() === 3 && failure()) {
          @if (failure() === 'badCode') { <button class="btn" (click)="again()">Scan again</button> }
          @else { <button class="btn" (click)="retry()">Try again</button> }
        }
      </div>
    </section>`,
  styles: `
    :host { display: block; }
    h1 { margin: 0; font: 600 26px/1 Barlow, sans-serif; letter-spacing: -.01em; }
    /* Pairing / entry screen */
    .pair { padding-inline: var(--s4); max-width: 560px; margin-inline: auto; text-align: center; padding-top: calc(9dvh + var(--sat)); padding-bottom: var(--s6);
      .tile { width: 76px; height: 76px; margin: 0 auto var(--s4); display: grid; place-items: center; border-radius: 24px; background: var(--glass-strong); border: 1px solid var(--glass-border);
        box-shadow: 0 12px 40px -8px color-mix(in srgb, var(--mint) 50%, transparent), inset 0 1px 0 rgba(255, 255, 255, .18);
        -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); svg { width: 38px; height: 38px; fill: var(--mint); } }
      h1 { font-size: 36px; margin-bottom: var(--s2); }
      .lead { color: var(--dim); margin: 0 0 var(--s5); }
      .bar { display: flex; gap: var(--s2); margin: 0 0 var(--s4);
        i { flex: 1; height: 4px; border-radius: 2px; background: var(--line); transition: background .3s; &.on { background: var(--mint); } } }
      .card { margin: 0 0 var(--s4); padding: var(--s4); text-align: start; min-height: 96px;
        h2.next { margin-top: var(--s4); } h2 { margin: 0 0 var(--s2); font: 600 18px Barlow, sans-serif; } p { margin: 0; color: var(--dim); }
        em { font-style: normal; color: var(--mint-text); }
        .status { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s2); .ok { color: var(--mint-text); font-weight: 600; } }
        .err { margin-top: var(--s3); } }
      textarea { width: 100%; padding: var(--s4); background: var(--glass); color: var(--text); border: 1px solid var(--glass-border); border-radius: 18px; font: 400 14px/1.4 ui-monospace, monospace; resize: none;
        -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
        &:focus { outline: none; border-color: var(--mint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--mint) 18%, transparent); } }
      .stack { display: grid; gap: var(--s2); } }
    .back { position: absolute; top: calc(var(--s2) + var(--sat)); inset-inline-start: var(--s2); width: 48px; height: 48px; display: grid; place-items: center; border-radius: 50%; color: var(--text);
      svg { width: 24px; height: 24px; fill: currentColor; } &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .err { color: var(--alert); margin: 0 0 var(--s3); }
    @media (prefers-reduced-motion: reduce) { .bar i { transition: none; } }`,
})
export class PairPage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly repair = inject(ActivatedRoute).snapshot.queryParamMap.get('again') === '1';
  protected readonly sessionError = this.session.error;
  protected readonly error = signal('');
  private readonly probe = inject(PAIR_PROBE);
  private readonly scanner = inject(PAIR_SCANNER);
  protected readonly canScan = this.scanner.canScan();
  protected readonly manual = signal(false);
  protected readonly titles = ['Start Dashy on your laptop', 'Scan the QR code', 'Connecting'];
  protected readonly messages = PAIR_MESSAGES;
  protected readonly step = signal(2); // 1 (start Dashy) is shown as done above the scan control
  protected readonly probeStep = signal<ProbeStep>('opening');
  protected readonly failure = signal<'unreachable' | 'badCode' | 'other' | null>(null);
  private last: Pairing | null = null;
  private gone = false;
  private redirect: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; if (this.redirect) clearTimeout(this.redirect); });
  }

  protected submit(text: string): void {
    const p = parsePairing(text.trim());
    if (!p) { this.error.set('That is not a valid pairing code.'); return; }
    void this.connect(p);
  }

  protected async scan(): Promise<void> {
    const p = await this.scanner.scan();
    if (!p) { this.error.set('Could not read a pairing QR code.'); return; }
    void this.connect(p);
  }

  protected retry(): void { if (this.last) void this.connect(this.last); }

  protected again(): void { this.failure.set(null); this.error.set(''); this.step.set(2); }

  // Probe first: a pairing is only saved once the laptop has said ready, so a failed try never disturbs the old one.
  private async connect(p: Pairing): Promise<void> {
    this.last = p;
    this.error.set('');
    this.failure.set(null);
    this.probeStep.set('opening');
    this.step.set(3);
    const r = await this.probe(p, (s) => { if (!this.gone) this.probeStep.set(s); });
    if (this.gone) return;
    if (!r.ok) { this.failure.set(r.reason); return; }
    this.session.pairWith(p, r.name);
    this.probeStep.set('done');
    this.redirect = setTimeout(() => void this.router.navigateByUrl('/home'), 600);
  }
}
