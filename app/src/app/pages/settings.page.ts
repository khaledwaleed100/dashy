import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Backgrounds } from '../backdrop';
import { BLUR_RANGE, DARKEN_RANGE } from '../bg-prefs';
import { DockSlots } from '../dock-prefs';
import { PageHead } from '../page-head';
import { AlertsCard } from '../alerts-card';
import { StartupCard } from '../startup-card';
import { SECTIONS, type SectionId } from '../sections';
import { Session } from '../session';
import { Sheet } from '../sheet';
import { THEMES, type ThemeId } from '../themes';

const pct = (v: number, r: { min: number; max: number }) => ((v - r.min) / (r.max - r.min)) * 100;

@Component({
  selector: 'app-settings-page',
  imports: [PageHead, Sheet, AlertsCard, StartupCard],
  template: `
    <app-page-head section="settings" />
    <section class="glass group">
      <h2>Appearance</h2>
      <button class="btn ghost rip bgbtn" (click)="bgOpen.set(true)"><span>Background</span><small>{{ current() }}</small></button>
    </section>

    <section class="glass group">
      <h2>Dock</h2>
      <p class="hint lead">Choose 4 sections for the dock</p>
      @for (id of dockIds; track id) {
        <button class="switch" role="switch" [attr.aria-checked]="picked().includes(id)" (click)="toggleDock(id)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="sections[id].icon" /></svg>
          <span>{{ sections[id].label }}</span><i class="knob"></i>
        </button>
      }
      @if (picked().includes(null)) { <p class="hint lead" role="status">Turn on one more to update the dock.</p> }
    </section>

    <app-alerts-card />
    <app-startup-card />

    <section class="glass group">
      <h2>Pairing</h2>
      <dl class="pairing">
        <div><dt>Laptop</dt><dd>{{ session.laptopName() }}</dd></div>
        <div><dt>Address</dt><dd class="addr">{{ address() }}</dd></div>
      </dl>
      <div class="pair-acts">
        <button class="btn ghost" (click)="repair()">Re-pair</button>
        <button class="btn ghost" (click)="session.unpair()">Unpair this laptop</button>
      </div>
    </section>

    <app-sheet [(open)]="bgOpen" title="Background">
      <div class="bgs" role="radiogroup" aria-label="Background">
        @for (id of themeIds; track id) {
          <button role="radio" [attr.aria-checked]="!photoOn() && bg.theme() === id" [attr.aria-label]="themes[id].name"
            [class.on]="!photoOn() && bg.theme() === id" [style.background]="tile(id)" (click)="bg.pickTheme(id)"></button>
        }
        @if (bg.photoUrl(); as url) {
          <button role="radio" [attr.aria-checked]="photoOn()" aria-label="Your photo" [class.on]="photoOn()" (click)="bg.usePhoto()"><img [src]="url" alt="" /></button>
        } @else {
          <button class="addp" aria-label="Add a photo" [disabled]="busy()" (click)="file.click()">{{ busy() ? '…' : '+' }}</button>
        }
      </div>
      <input #file type="file" accept="image/*" hidden (change)="onFile($event)" />

      @if (photoOn()) {
        <label class="slider"><span>Blur photo</span>
          <input type="range" [min]="blur.min" [max]="blur.max" [value]="bg.prefs().blur" [style.--p]="fill(bg.prefs().blur, blur)" (input)="bg.setBlur(num($event))" (change)="bg.sliderReleased()" />
        </label>
        <label class="slider"><span>Darken photo (keeps text readable)</span>
          <input type="range" [min]="darken.min" [max]="darken.max" [value]="bg.prefs().darken" [style.--p]="fill(bg.prefs().darken, darken)" (input)="bg.setDarken(num($event))" (change)="bg.sliderReleased()" />
        </label>
        <button class="switch" role="switch" [attr.aria-checked]="bg.prefs().photoAccents" (click)="bg.setPhotoAccents(!bg.prefs().photoAccents)">
          <span>Use colours from my photo</span><i class="knob"></i>
        </button>
        <div class="photo-acts">
          <button class="btn ghost small" [disabled]="busy()" (click)="file.click()">Choose another photo</button>
          <button class="btn ghost small" [disabled]="busy()" (click)="bg.removePhoto()">Remove photo</button>
        </div>
      }
    </app-sheet>`,
  styles: `
    :host { display: block; }
    .pairing { margin: 0 0 var(--s3); display: grid; gap: var(--s2);
      div { display: flex; justify-content: space-between; gap: var(--s3); } dt { color: var(--dim); } dd { margin: 0; min-width: 0; overflow-wrap: anywhere; text-align: end; }
      .addr { font: 400 14px ui-monospace, monospace; user-select: text; -webkit-user-select: text; } }
    .pair-acts { display: grid; gap: var(--s2); }
    .lead { margin: 0; }
    app-alerts-card, app-startup-card { display: block; margin-top: var(--gap); }
    app-startup-card:not(:has(section)) { margin: 0; }
    app-startup-card + section { margin-top: var(--gap); }
    .bgbtn { display: flex; justify-content: space-between; align-items: center; padding: 0 var(--s4);
      small { color: var(--dim); font-weight: 400; font-size: 14px; } }
    .switch svg { width: 22px; height: 22px; fill: currentColor; opacity: .8; flex: none; }
    .bgs { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--s2); margin-bottom: var(--s2);
      button { aspect-ratio: 9 / 14; min-height: var(--tap); border-radius: 12px; border: 2px solid transparent; padding: 0; overflow: hidden; cursor: pointer; color: var(--text);
        transition: transform .18s var(--ease), border-color .2s var(--ease);
        &:active { transform: scale(.92); }
        &.on { border-color: var(--mint); box-shadow: 0 4px 14px var(--shadow); }
        &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
      img { display: block; width: 100%; height: 100%; object-fit: cover; }
      .addp { background: var(--glass); border: 1.5px dashed var(--glass-border); font-size: 22px; } }
    .slider { margin-top: var(--s2); }
    .photo-acts { display: flex; flex-wrap: wrap; gap: var(--s2); margin-top: var(--s3);
      .small { min-height: var(--tap); width: auto; padding: 0 var(--s4); } }
    @media (prefers-reduced-motion: reduce) { .bgs button { transition: none; } }`,
})
export class SettingsPage {
  protected readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly dock = inject(DockSlots);
  protected readonly bg = inject(Backgrounds);
  protected readonly themeIds = Object.keys(THEMES) as ThemeId[];
  protected readonly themes = THEMES;
  protected readonly sections = SECTIONS;
  protected readonly dockIds = (Object.keys(SECTIONS) as SectionId[]).filter((id) => id !== 'settings');
  protected readonly blur = BLUR_RANGE;
  protected readonly darken = DARKEN_RANGE;
  protected readonly bgOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly photoOn = computed(() => this.bg.prefs().photo && !!this.bg.photoUrl());
  protected readonly current = computed(() => (this.photoOn() ? 'Your photo' : THEMES[this.bg.theme()].name));
  // the dock's four slots; a slot turned off stays empty (null) until another section fills it, then the dock updates
  protected readonly picked = signal<(SectionId | null)[]>([...this.dock.slots()]);

  protected tile(id: ThemeId): string {
    const v = THEMES[id].vars;
    return `linear-gradient(160deg, ${v['--mint']}, ${v['--ink']})`;
  }

  protected fill(v: number, r: { min: number; max: number }): string { return String(pct(v, r)); }
  protected num(e: Event): number { return Number((e.target as HTMLInputElement).value); }

  protected async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = ''; // the same file can be picked again
    if (!f) return;
    this.busy.set(true);
    try {
      await this.bg.addPhoto(f);
    } catch (err) {
      this.session.say((err as Error).message, true);
    } finally {
      this.busy.set(false);
    }
  }

  protected toggleDock(id: SectionId): void {
    const slots = [...this.picked()];
    const at = slots.indexOf(id);
    if (at >= 0) {
      slots[at] = null;
    } else {
      const hole = slots.indexOf(null);
      if (hole < 0) { this.session.say('The dock holds 4. Turn one off first.'); return; }
      slots[hole] = id;
    }
    this.picked.set(slots);
    if (!slots.includes(null)) this.dock.set(slots as SectionId[]);
  }

  protected readonly address = computed(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('pairing') ?? '') as { url?: string };
      return new URL((raw.url ?? '').replace('ws://', 'http://')).host || '—';
    } catch { return '—'; }
  });

  // the old pairing stays until a new one is confirmed on the pair screen
  protected repair(): void { void this.router.navigateByUrl('/pair?again=1'); }
}
