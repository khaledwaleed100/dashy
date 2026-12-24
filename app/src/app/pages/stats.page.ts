import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CpuGuidePrefs, CpuTempGuide } from '../cpu-temp-guide';
import { PageHead } from '../page-head';
import { bytes, pct, rate } from '../format';
import { PowerState } from '../power-state';
import { Rings } from '../rings';
import { ScrollFade } from '../scroll-fade';
import { Session } from '../session';
import { Skeleton } from '../skeleton';
import { statusOf } from '../status';
import { Trace } from '../trace';
import { has } from '../features';

@Component({
  selector: 'app-stats-page',
  imports: [PageHead, Rings, Trace, ScrollFade, Skeleton, CpuTempGuide, RouterLink],
  template: `
    <app-page-head section="stats" />
    <a class="btn ghost day" routerLink="/history">Last 24 hours</a>
    @if (conn.stats(); as s) {
      <section class="glass hero">
        @if (status(); as st) { <app-rings [cpu]="s.cpu.load" [gpu]="s.gpu?.load ?? null" [word]="st.word" [note]="st.note" /> }
        <div class="legend">
          <span class="cpu"><i></i>CPU {{ s.cpu.load }}%</span>
          @if (s.gpu) { <span class="gpu"><i></i>GPU {{ s.gpu.load }}%</span> }
        </div>
        <app-trace [cpu]="cpuHist()" [gpu]="gpuHist()" />
      </section>

      <section class="glass list">
        <ul class="rows">
          <li><span>CPU temperature</span><b>{{ s.cpu.temp === null ? '—' : s.cpu.temp + '°C' }}</b>
            @if (s.cpu.temp === null && canSetUp()) { <button class="link setup" (click)="guide.set(true)">Set up CPU temperature</button> }
          </li>
          @if (s.gpu; as g) {
            <li><span>GPU temperature</span><b>{{ g.temp }}°C</b></li>
            <li class="bar"><span>VRAM</span><b>{{ bytes(g.vramUsed) }} of {{ bytes(g.vramTotal) }}</b><u [style.--w]="pct(g.vramUsed, g.vramTotal)"></u></li>
          } @else {
            <li><span>NVIDIA GPU</span><b>Not found</b></li>
          }
          <li class="bar"><span>Memory</span><b>{{ bytes(s.ram.used) }} of {{ bytes(s.ram.total) }}</b><u [style.--w]="pct(s.ram.used, s.ram.total)"></u></li>
          @if (s.disk; as d) {
            <li class="bar"><span>Disk</span><b>{{ bytes(d.used) }} of {{ bytes(d.total) }}</b><u [style.--w]="pct(d.used, d.total)"></u></li>
          }
          <li><span>Network</span><b>↓ {{ rate(s.net.rx) }}  ↑ {{ rate(s.net.tx) }}</b></li>
        </ul>
      </section>

      <button class="btn boost" [disabled]="boosting()" (click)="boost()">{{ boosting() ? 'Boosting… this can take a few seconds' : 'Boost: free up memory' }}</button>
      <p class="hint">Asks Windows to release memory held by background apps. It's temporary: Windows hands memory back as apps need it.</p>

      @if (s.procs.length) {
        <section class="glass list">
          <h2>Top apps</h2>
          <ul class="rows scroll-area">
            @for (p of s.procs; track p.name) { <li><span>{{ p.name }}</span><b>{{ p.cpu }}% · {{ bytes(p.mem) }}</b></li> }
          </ul>
        </section>
      }
    } @else {
      <p class="sr" role="status">Connecting to your laptop…</p>
      <section class="glass wait" aria-hidden="true"><app-skeleton [rows]="4" /></section>
      <section class="glass wait" aria-hidden="true"><app-skeleton [rows]="3" /></section>
    }
    <app-cpu-temp-guide [(open)]="guide" />`,
  styles: `
    :host { display: block; }
    .hero { padding: var(--s5) var(--s4) var(--s4); }
    .legend { display: flex; justify-content: center; gap: var(--s5); margin: var(--s4) 0 var(--s3); font: 500 17px/1 'Barlow Condensed', sans-serif;
      span { display: inline-flex; align-items: center; gap: var(--s2); }
      i { width: 9px; height: 9px; border-radius: 50%; }
      .cpu i { background: var(--mint); } .gpu i { background: var(--sky); } }
    .list h2 { margin-bottom: 0; }
    .wait { padding: var(--card-pad); }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; margin: 0; }
    .day { min-height: var(--tap); margin-bottom: var(--gap); text-decoration: none; }
    .boost { margin-top: var(--s3); }
    .setup { width: 100%; padding: 0; text-align: left; color: var(--mint-text); text-decoration: underline; }`,
})
export class StatsPage {
  private readonly session = inject(Session);
  protected readonly conn = this.session.conn;
  protected readonly bytes = bytes;
  protected readonly rate = rate;
  protected readonly pct = pct;
  private readonly power = inject(PowerState);
  protected readonly boosting = this.power.boosting;
  protected readonly guide = signal(false);
  private readonly guidePrefs = inject(CpuGuidePrefs);
  // an old laptop program (no alerts either) can't say what is missing
  protected readonly canSetUp = computed(() => !this.guidePrefs.hidden() && has(this.conn, 'alerts'));
  protected readonly status = computed(() => { const s = this.conn.stats(); return s ? statusOf(s) : null; });
  protected readonly cpuHist = computed(() => this.conn.history().map((s) => s.cpu.load));
  protected readonly gpuHist = computed(() => (this.conn.stats()?.gpu ? this.conn.history().map((s) => s.gpu?.load ?? 0) : null));

  protected async boost(): Promise<void> {
    this.boosting.set(true);
    const r = await this.session.run('pc.boost', undefined, 45_000); // trimming every app's memory can take many seconds
    this.boosting.set(false);
    if (!r.ok) return;
    const freed = (r.data as { freed?: number } | null)?.freed ?? 0;
    this.session.say(freed >= 50 * 1024 ** 2 ? `Freed ${bytes(freed)} of memory` : 'Memory is already lean. Nothing much to free.');
  }
}
