import { Component, DestroyRef, computed, effect, inject, input, output, signal, viewChild, type ElementRef } from '@angular/core';
import { appName } from './appname';
import { Backgrounds } from './backdrop';
import { BLUR_PHOTO } from './blur-photo';
import { activeLine, fmtTime, positionAt, vivid } from './playback';
import type { ArtState, LyricsState, TrackState } from './protocol';

export type Transport = 'media.prev' | 'media.playPause' | 'media.next' | 'media.shuffle' | 'media.repeat';

function coverAccent(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 8;
        const x = c.getContext('2d');
        if (!x) return resolve(null);
        x.drawImage(img, 0, 0, 8, 8);
        const d = x.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4;
        resolve(vivid(r / n, g / n, b / n, document.documentElement.style.getPropertyValue('color-scheme') === 'light'));
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const GLOW_PX = 40;

@Component({
  selector: 'app-player',
  host: { '[style.--accent]': 'accent()' },
  template: `
    @if (track(); as t) {
      @if (glow(); as src) { <img class="ambient" [src]="src" alt="" aria-hidden="true" /> }
      <div class="stage">
        @for (k of [t.key]; track k) {
          <div class="art" [class.paused]="!t.playing">
            @if (artSrc(); as src) { <img [src]="src" [alt]="'Cover of ' + t.album" /> }
            @else { <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z" /></svg> }
            @if (t.playing) { <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span> }
          </div>
        }
        @for (k of [t.key]; track k) {
          <div class="meta"><h2 dir="auto" [attr.title]="t.title || null">{{ t.title || 'Unknown title' }}</h2><p dir="auto">{{ t.artist }}</p></div>
          @if (t.sessions && t.sessions.length > 1) {
            <div class="sources" role="radiogroup" aria-label="Music source">
              @for (s of t.sessions; track s.app) {
                <button class="rip chip" role="radio" [attr.aria-checked]="s.app === t.app" [class.on]="s.app === t.app" (click)="pick.emit(s.app)">{{ appName(s.app) }}@if (s.playing) { <i></i> }</button>
              }
            </div>
          } @else if (t.app) { <p class="from">Playing from {{ appName(t.app) }}</p> }
        }
      </div>

      <div class="prog" role="progressbar" aria-label="Song progress" [attr.aria-valuenow]="Math.round(pos())" [attr.aria-valuemax]="Math.round(t.duration)">
        <div class="bar"><i [style.transform]="'translateX(' + (pct() - 100) + '%)'"></i></div>
        <div class="times"><span>{{ fmt(pos()) }}</span><span>{{ fmt(t.duration) }}</span></div>
      </div>
    } @else {
      <div class="idle">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z" /></svg>
        <h2>Nothing is playing</h2>
        <p>Start a song on your laptop and it shows up here.</p>
      </div>
    }

    <div class="transport glass">
      @if (track()?.shuffle != null) {
        <button class="btn ghost round side" [class.on]="track()!.shuffle" [attr.aria-pressed]="track()!.shuffle" [attr.aria-label]="track()!.shuffle ? 'Shuffle on' : 'Shuffle off'" (click)="press.emit('media.shuffle')"><svg viewBox="0 0 24 24"><path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" /></svg></button>
      } @else { <span class="side"></span> }
      <button class="btn ghost round" aria-label="Previous track" (click)="press.emit('media.prev')"><svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg></button>
      @for (k of [track()?.playing]; track k) {
        <button class="btn round main" [class.pulse]="track() !== null" [attr.aria-label]="track()?.playing ? 'Pause' : 'Play'" (click)="press.emit('media.playPause')">
          @if (track()?.playing) { <svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z" /></svg> } @else { <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg> }
        </button>
      }
      <button class="btn ghost round" aria-label="Next track" (click)="press.emit('media.next')"><svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg></button>
      @if (track()?.repeat != null) {
        <button class="btn ghost round side" [class.on]="track()!.repeat !== 'off'" [attr.aria-label]="'Repeat: ' + (track()!.repeat === 'track' ? 'one song' : track()!.repeat === 'list' ? 'all' : 'off')" (click)="press.emit('media.repeat')">
          @if (track()!.repeat === 'track') { <svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z" /></svg> }
          @else { <svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" /></svg> }
        </button>
      } @else { <span class="side"></span> }
    </div>

    @if (track()) {
      <section class="lyrics" aria-label="Lyrics">
        @if (lines(); as l) {
          @if (l.lines; as ls) {
            <div class="scroll" #panel (pointerdown)="hold()" (wheel)="hold()" (touchstart)="hold()" [class.plain]="!l.synced">
              @for (line of ls; track $index) { <p dir="auto" [class.on]="$index === active()" [class.past]="l.synced && $index < active()">{{ line.text }}</p> }
            </div>
          } @else { <p class="note">No lyrics found for this song.</p> }
        } @else { <p class="note">Looking for lyrics…</p> }
      </section>
    }`,
  styles: `
    :host { display: flex; flex-direction: column; position: relative; min-width: 0; max-width: 100%; overflow-x: clip; --acc: var(--accent, var(--mint));
      /* fill the screen between the page head and the dock, from the real chrome: header (24 + 32 pill + 16, plus the top inset),
         page head (48 + 12 gap), the dock, and the page's 24 px above it. Cover, chips, progress and transport always fit
         above the dock on a 360 x 780 phone; lyrics take what is left and scroll in their own panel (96 px at least). */
      min-height: calc(100dvh - var(--sat) - var(--sab) - (var(--s5) + 32px + var(--s4)) - (var(--tap) + var(--s3)) - var(--dock-h, 80px) - var(--s5)); }
    .ambient { position: fixed; inset: -10% -20% auto; height: 70vh; width: 140%; object-fit: cover; opacity: .2; z-index: -1; pointer-events: none;
      mask-image: linear-gradient(#000 40%, transparent); animation: ambient 1s var(--ease) both; }
    @keyframes ambient { from { opacity: 0; } }
    .stage { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: var(--s2); padding-top: var(--s1); }
    .art { position: relative; width: min(62vw, 300px, 24dvh); aspect-ratio: 1; border-radius: 28px; overflow: hidden; background: linear-gradient(135deg, var(--track), var(--panel));
      box-shadow: 0 14px 36px -14px color-mix(in srgb, var(--acc) 45%, transparent), 0 0 0 1px #ffffff14;
      transition: transform .6s var(--ease); animation: artIn .7s var(--ease) both; display: grid; place-items: center; }
    .art.paused { transform: scale(.92); box-shadow: 0 10px 24px -14px color-mix(in srgb, var(--acc) 35%, transparent), 0 0 0 1px #ffffff14; }
    .art img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .art > svg { width: 38%; fill: var(--dim); opacity: .6; }
    @keyframes artIn { from { opacity: 0; transform: scale(.88) translateY(8px); } }
    .eq { position: absolute; left: var(--s4); bottom: var(--s4); display: flex; align-items: flex-end; gap: 3px; height: 20px; padding: 6px 8px; border-radius: 10px; background: #000c; box-sizing: content-box; }
    .eq i { width: 3px; height: 100%; border-radius: 2px; background: var(--acc); transform-origin: bottom; animation: eq 900ms ease-in-out infinite alternate; }
    .eq i:nth-child(2) { animation-delay: -300ms; animation-duration: 700ms; } .eq i:nth-child(3) { animation-delay: -600ms; animation-duration: 1100ms; } .eq i:nth-child(4) { animation-delay: -150ms; animation-duration: 800ms; }
    @keyframes eq { from { transform: scaleY(.25); } to { transform: scaleY(1); } }
    .meta { text-align: center; width: 100%; min-width: 0; animation: metaIn .6s var(--ease) both; }
    .meta h2 { margin: 0; font: 700 28px/1.15 'Barlow Condensed', sans-serif; color: var(--text); overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    /* phones up to 820 px tall: one line with an ellipsis so the transport stays above the dock (full title in the title attribute) */
    @media (max-height: 820px) { .meta h2 { -webkit-line-clamp: 1; } }
    .meta p { margin: var(--s1) 0 0; color: var(--dim); }
    @keyframes metaIn { from { opacity: 0; transform: translateY(10px); } }
    .sources { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s2); }
    .chip { display: inline-flex; align-items: center; gap: 6px; min-height: var(--tap); padding: 0 var(--s3); border-radius: 99px; background: var(--glass); border: 1px solid var(--glass-border); color: var(--dim); font: 600 13px Barlow, sans-serif; cursor: pointer; }
    .chip.on { color: var(--text); background: var(--glass-strong); border-color: color-mix(in srgb, var(--mint) 60%, transparent); }
    .chip i { width: 6px; height: 6px; border-radius: 50%; background: var(--mint); }
    .from { margin: 0; font-size: 13px; color: var(--dim); text-align: center; }
    .prog { margin-top: var(--s3); }
    .bar { height: 6px; border-radius: 6px; background: var(--track); overflow: hidden; }
    .bar i { display: block; height: 100%; border-radius: 6px; background: var(--acc); transition: transform .26s linear; }
    .times { display: flex; justify-content: space-between; margin-top: var(--s2); font-size: 13px; color: var(--dim); }
    .idle { flex: 1; align-content: center; text-align: center; padding: var(--s5) 0; display: grid; justify-items: center; gap: var(--s2);
      svg { width: 64px; fill: var(--dim); opacity: .5; } h2 { margin: var(--s2) 0 0; font: 700 28px 'Barlow Condensed', sans-serif; } p { margin: 0; color: var(--dim); } }
    .transport { display: flex; justify-content: center; align-items: center; gap: var(--s2); margin: var(--s3) auto; width: fit-content; max-width: 100%; padding: var(--s2) var(--s1); border-radius: 44px; }
    .side { width: var(--tap); min-height: var(--tap); height: var(--tap); flex: none; }
    .round.side svg { width: 22px; height: 22px; }
    .round.side.on { color: var(--acc); border-color: var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); box-shadow: 0 0 14px color-mix(in srgb, var(--acc) 35%, transparent); }
    .round { flex: none; width: 56px; min-height: 56px; height: 56px; padding: 0; border-radius: 50%; }
    .round svg { width: 26px; height: 26px; fill: currentColor; }
    .round.main { width: 72px; height: 72px; min-height: 72px; svg { width: 34px; height: 34px; } animation: swap .35s var(--ease) both; position: relative; }
    .round.main.pulse::after { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--blue-edge); animation: ring .8s var(--ease) both; pointer-events: none; }
    @keyframes swap { from { transform: scale(.85); } }
    @keyframes ring { from { transform: scale(1); opacity: .9; } to { transform: scale(1.7); opacity: 0; } }
    .lyrics { flex: 1 0 96px; position: relative; contain: size; }
    .scroll { position: absolute; inset: 0; overflow-y: auto; padding: var(--s6) 0; scroll-behavior: smooth; overscroll-behavior: contain; scrollbar-width: none;
      mask-image: linear-gradient(transparent, #000 22%, #000 78%, transparent); }
    .scroll::-webkit-scrollbar { display: none; }
    .scroll p { margin: 0; padding: var(--s2) 0; font: 600 24px/1.25 Barlow, sans-serif; color: var(--text); opacity: .32; transform-origin: center; transform: scale(.9); text-align: start; overflow-wrap: anywhere;
      transition: opacity .35s var(--ease), transform .35s var(--ease); }
    .scroll p.on { opacity: 1; transform: scale(1); color: var(--acc); text-shadow: 0 0 18px color-mix(in srgb, var(--acc) 45%, transparent); }
    /* over the owner's photo: no coloured light behind text, and the sung line nearly as light as the rest */
    :host-context(html.photo) .art, :host-context(html.photo) .art.paused { box-shadow: 0 0 0 1px #ffffff14; }
    :host-context(html.photo) .scroll p.on { color: color-mix(in srgb, var(--acc) 8%, var(--text)); text-shadow: none; }
    .scroll p.past { opacity: .5; }
    .scroll.plain p { opacity: .85; transform: none; font-size: 18px; font-weight: 400; }
    .note { text-align: center; color: var(--dim); margin: var(--s5) 0; }
    @media (prefers-reduced-motion: reduce) { .art, .meta, .ambient, .round.main, .eq i, .round.main.pulse::after { animation: none; } .scroll { scroll-behavior: auto; } .art, .scroll p, .bar i { transition: none; } }`,
})
export class Player {
  track = input<TrackState | null>(null);
  art = input<ArtState | null>(null);
  lyrics = input<LyricsState | null>(null);
  press = output<Transport>();
  pick = output<string>(); // a media source (program) chosen from the chips
  protected readonly appName = appName;

  protected readonly Math = Math;
  protected readonly fmt = fmtTime;
  protected readonly now = signal(Date.now());
  protected readonly accent = signal<string | null>(null);
  protected readonly pos = computed(() => { const t = this.track(); return t ? positionAt(t, this.now()) : 0; });
  protected readonly pct = computed(() => { const t = this.track(); return t && t.duration > 0 ? Math.min(100, (this.pos() / t.duration) * 100) : 0; });
  protected readonly artSrc = computed(() => { const a = this.art(), t = this.track(); return a && t && a.key === t.key ? a.data : null; });
  // undefined = lyrics for this song haven't arrived yet
  protected readonly lines = computed(() => { const l = this.lyrics(), t = this.track(); return l && t && l.key === t.key ? l : undefined; });
  protected readonly active = computed(() => { const l = this.lines(); return l?.synced && l.lines ? activeLine(l.lines, this.pos() + 0.25) : -1; });
  /** The cover, blurred once per song, as a soft light behind the page. Not over the owner's photo: it would lift the shade its text needs. */
  protected readonly glow = signal<string | null>(null);
  private readonly blur = inject(BLUR_PHOTO);
  private readonly bg = inject(Backgrounds);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private holdUntil = 0;

  constructor() {
    const id = setInterval(() => this.now.set(Date.now()), 250);
    inject(DestroyRef).onDestroy(() => clearInterval(id));

    effect(() => { // cover colours drive the glow and progress colour
      const src = this.artSrc();
      if (!src) { this.accent.set(null); return; }
      void coverAccent(src).then((c) => this.accent.set(c));
    });

    effect((onCleanup) => {
      const src = this.bg.prefs().photo ? null : this.artSrc();
      let url: string | null = null, over = false;
      onCleanup(() => { over = true; this.glow.set(null); if (url) URL.revokeObjectURL(url); });
      if (!src?.startsWith('data:image/')) return;
      void fetch(src).then((r) => r.blob()).then((b) => this.blur(b, GLOW_PX)).then((soft) => {
        if (!over) this.glow.set(url = URL.createObjectURL(soft));
      }).catch(() => { /* no glow behind this song */ });
    });

    effect(() => { // keep the sung line centred, unless the user is scrolling the lyrics themselves
      const i = this.active(), p = this.panel()?.nativeElement;
      if (i < 0 || !p || Date.now() < this.holdUntil) return;
      const el = p.children[i] as HTMLElement | undefined;
      if (el) p.scrollTo({ top: el.offsetTop - p.clientHeight / 2 + el.clientHeight / 2 });
    });
  }

  protected hold(): void { this.holdUntil = Date.now() + 4000; }
}
