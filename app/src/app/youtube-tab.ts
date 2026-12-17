import { Component, effect, input, output, signal } from '@angular/core';
import type { Connection } from './connection';
import { Fader } from './fader';
import { fmtTime } from './playback';
import type { YtResult, YtState } from './protocol';
import { throttle } from './throttle';
import { ytInput } from './ytinput';

@Component({
  selector: 'app-youtube',
  imports: [Fader],
  template: `
    <form class="search" (submit)="$event.preventDefault(); go(q.value)">
      <input #q dir="auto" type="search" enterkeyhint="search" autocomplete="off" aria-label="Search YouTube or paste a link" placeholder="Search YouTube or paste a link" />
      <button class="btn" type="submit" [disabled]="searching()">{{ searching() ? 'Searching…' : 'Search' }}</button>
    </form>

    @if (state(); as y) {
      <section class="remote">
        <p class="label">Playing on your laptop @if (y.ad) { <span class="ad">Ad</span> }</p>
        <h2 dir="auto">{{ y.title }}</h2>
        <app-fader label="Position" [value]="Math.round(y.position)" [max]="Math.max(1, Math.round(y.duration))" [text]="fmt(y.position) + ' / ' + fmt(y.duration)" (changed)="seek($event)" />
        <div class="transport">
          <button class="btn ghost round" aria-label="Back 10 seconds" (click)="cmd('yt.seek', { delta: -10 })"><svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z" /></svg><small>10</small></button>
          <button class="btn round main" [attr.aria-label]="y.playing ? 'Pause' : 'Play'" (click)="cmd('yt.playPause')">
            @if (y.playing) { <svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z" /></svg> } @else { <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg> }
          </button>
          <button class="btn ghost round" aria-label="Forward 10 seconds" (click)="cmd('yt.seek', { delta: 10 })"><svg viewBox="0 0 24 24"><path d="M12 5V1l5 5-5 5V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z" /></svg><small>10</small></button>
        </div>
        <div class="trio">
          <button class="btn ghost" (click)="cmd('yt.prev')">Previous</button>
          <button class="btn ghost" (click)="cmd('yt.next')">Next</button>
          <button class="btn ghost" (click)="cmd('yt.fullscreen')">Fullscreen</button>
        </div>
        <app-fader label="Video volume" [value]="y.volume" (changed)="volume($event)" />
      </section>
    }

    @if (results().length) {
      <ul class="results" aria-label="Search results">
        @for (r of results(); track r.id) {
          <li><button class="rip row" (click)="play(r)">
            <span class="thumb"><img [src]="r.thumb" alt="" loading="lazy" />@if (r.duration) { <b>{{ r.duration }}</b> }</span>
            <span class="txt"><strong dir="auto">{{ r.title }}</strong><small dir="auto">{{ r.channel }}</small></span>
          </button></li>
        }
      </ul>
    } @else if (!state() && !searching()) {
      <p class="hint">Search for a video or paste a link. It opens in Chrome on your laptop, and this screen becomes its remote.</p>
    }

    <section class="account">
      @if (signedIn() === true) {
        <p><span class="dot"></span>Signed in to Google on your laptop</p>
        <button class="btn ghost small" (click)="signin()">Switch account</button>
      } @else {
        <button class="btn ghost" (click)="signin()">Sign in with Google</button>
        <p class="hint">Opens Google's sign-in page on your laptop. You type your password there; this app never sees it. You stay signed in, so Premium, history and recommendations work.</p>
      }
    </section>`,
  styles: `
    :host { display: block; }
    .search { display: grid; grid-template-columns: 1fr auto; gap: var(--s3); }
    .search input { min-width: 0; height: 52px; padding: 0 var(--s4); border-radius: 16px; border: 1px solid var(--line); background: var(--panel); color: var(--text); font: 400 16px Barlow, sans-serif; }
    .search input:focus { outline: none; border-color: var(--mint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--mint) 15%, transparent); }
    .search .btn { width: auto; min-width: 110px; }
    .remote { margin-top: var(--s5); padding: var(--s5) 0 var(--s4); border-top: 1px solid var(--line); display: grid; gap: var(--s4); }
    .label { margin: 0; font-size: 14px; color: var(--dim); display: flex; gap: var(--s2); align-items: center; }
    .ad { padding: 1px 8px; border-radius: 99px; background: var(--hot); color: #000; font-weight: 600; font-size: 12px; }
    h2 { margin: 0; font: 700 24px/1.15 'Barlow Condensed', sans-serif; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .transport { display: flex; justify-content: center; align-items: center; gap: var(--s5); }
    .round { width: 56px; min-height: 56px; height: 56px; padding: 0; border-radius: 50%; position: relative; }
    .round svg { width: 26px; height: 26px; fill: currentColor; }
    .round small { position: absolute; font: 700 9px 'Barlow Condensed', sans-serif; top: 50%; left: 50%; transform: translate(-50%, -38%); }
    .round.main { width: 72px; height: 72px; min-height: 72px; } .round.main svg { width: 32px; height: 32px; }
    .trio { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--s2); }
    .trio .btn { min-height: 46px; padding: 0 var(--s2); font-size: 14px; }
    .results { list-style: none; margin: var(--s5) 0 0; padding: 0; }
    .row { display: grid; grid-template-columns: 124px 1fr; gap: var(--s3); width: 100%; padding: var(--s3) 0; background: none; border: 0; border-top: 1px solid var(--line); color: var(--text); text-align: left; cursor: pointer; font: inherit; transition: background .2s var(--ease); }
    .row:active { background: var(--panel); }
    .row:focus-visible { outline: 2px solid var(--mint); outline-offset: -2px; }
    @media (hover: hover) { .row:hover { background: var(--panel); } }
    .thumb { position: relative; aspect-ratio: 16 / 9; border-radius: 10px; overflow: hidden; background: var(--track); }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb b { position: absolute; right: 4px; bottom: 4px; padding: 1px 6px; border-radius: 6px; background: #000c; font: 600 12px Barlow, sans-serif; }
    .txt { display: grid; align-content: center; gap: var(--s1); min-width: 0; }
    .txt strong { font-weight: 600; line-height: 1.25; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .txt small { color: var(--dim); font-size: 14px; }
    .hint { margin: var(--s4) 0 0; font-size: 14px; color: var(--dim); }
    .account { margin-top: var(--s6); padding-top: var(--s4); border-top: 1px solid var(--line); display: grid; gap: var(--s3); justify-items: start; }
    .account p { margin: 0; display: flex; align-items: center; gap: var(--s2); }
    .account .btn:not(.small) { justify-self: stretch; } .account .small { width: auto; min-height: 44px; padding: 0 var(--s5); }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--mint); box-shadow: 0 0 8px var(--mint-glow); }`,
})
export class YoutubeTab {
  conn = input.required<Connection>();
  say = output<{ text: string; bad: boolean }>();

  protected readonly Math = Math;
  protected readonly fmt = fmtTime;
  protected readonly state = signal<YtState | null>(null);
  protected readonly signedIn = signal<boolean | null>(null);
  protected readonly results = signal<YtResult[]>([]);
  protected readonly searching = signal(false);
  private holdUntil = 0; // while dragging the seek bar, don't let polling move it under the finger
  private readonly sendSeek = throttle((s: number) => void this.cmd('yt.seek', { to: s }), 250);
  private readonly sendVolume = throttle((l: number) => void this.cmd('yt.volume', { level: l }), 150);

  constructor() {
    // Poll the laptop's player once a second while this tab is on screen (the agent never launches Chrome for this).
    effect((onCleanup) => {
      const c = this.conn();
      if (c.state() !== 'online') return;
      let busy = false, n = 0;
      const poll = async () => {
        if (busy) return;
        busy = true;
        try {
          const s = (await c.send('yt.state')) as YtState | null;
          if (Date.now() >= this.holdUntil) this.state.set(s);
          if (n++ % 3 === 0) this.signedIn.set(((await c.send('yt.account')) as { signedIn: boolean }).signedIn);
        } catch { /* quiet: the connection banner already tells the story */ } finally { busy = false; }
      };
      void poll();
      const id = setInterval(poll, 1000);
      onCleanup(() => clearInterval(id));
    });
  }

  protected async go(text: string): Promise<void> {
    const i = ytInput(text);
    if (!i) return;
    if (i.kind === 'url') { await this.cmd('yt.open', { url: i.url }, 'Opening on your laptop'); return; }
    this.searching.set(true); this.results.set([]);
    const r = await this.cmd('yt.search', { query: i.query });
    if (r.ok) this.results.set(r.data as YtResult[]);
    this.searching.set(false);
    if (r.ok && !(r.data as YtResult[]).length) this.say.emit({ text: 'No videos found. Try different words.', bad: true });
  }

  protected play(r: YtResult): void {
    void this.cmd('yt.open', { url: `https://www.youtube.com/watch?v=${r.id}` }, 'Opening on your laptop');
  }

  protected seek(seconds: number): void {
    this.holdUntil = Date.now() + 1500;
    this.state.update((s) => s && { ...s, position: seconds });
    this.sendSeek(seconds);
  }

  protected volume(level: number): void {
    this.state.update((s) => s && { ...s, volume: level });
    this.sendVolume(level);
  }

  protected signin(): void { void this.cmd('yt.signin', undefined, 'Sign-in page opened on your laptop'); }

  protected async cmd(name: string, args?: Record<string, unknown>, okText?: string): Promise<{ ok: boolean; data?: unknown }> {
    try {
      const data = await this.conn().send(name, args);
      if (okText) this.say.emit({ text: okText, bad: false });
      return { ok: true, data };
    } catch (e) {
      this.say.emit({ text: (e as Error).message, bad: true });
      return { ok: false };
    }
  }
}
