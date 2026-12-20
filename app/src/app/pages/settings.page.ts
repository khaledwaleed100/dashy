import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PageHead } from '../page-head';
import { Session } from '../session';
import { THEMES, applyTheme, loadTheme, type ThemeId } from '../themes';

@Component({
  selector: 'app-settings-page',
  imports: [PageHead],
  template: `
    <app-page-head section="settings" />
    <section class="glass group">
      <h2>Appearance</h2>
      <div class="themes" role="radiogroup" aria-label="Theme">
        @for (id of themeIds; track id) {
          <button class="rip chip" role="radio" [attr.aria-checked]="theme() === id" [class.on]="theme() === id" (click)="setTheme(id)">
            <i [style.background]="themes[id].vars['--mint']"></i><i [style.background]="themes[id].vars['--sky']"></i>
            <span>{{ themes[id].name }}</span>
          </button>
        }
      </div>
    </section>
    <button class="btn ghost unpair" (click)="unpair()">Unpair this laptop</button>`,
  styles: `
    :host { display: block; }
    .unpair { margin-top: var(--s5); }
    .themes { display: grid; gap: var(--grid-gap);
      .chip { display: flex; align-items: center; gap: var(--s2); min-height: 50px; padding: 0 var(--s4); border-radius: 16px; background: var(--glass); border: 1px solid var(--glass-border); color: var(--text); font: 600 16px Barlow, sans-serif; cursor: pointer;
        transition: border-color .2s var(--ease), transform .18s var(--ease), background .2s var(--ease);
        i { width: 14px; height: 14px; border-radius: 50%; } span { margin-left: var(--s2); }
        &:active { transform: scale(.98); }
        &.on { border-color: color-mix(in srgb, var(--mint) 70%, transparent); background: var(--glass-strong); }
        &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } } }
    @media (hover: hover) { .themes .chip:hover { background: var(--glass-strong); } }`,
})
export class SettingsPage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly themeIds = Object.keys(THEMES) as ThemeId[];
  protected readonly themes = THEMES;
  protected readonly theme = signal<ThemeId>(loadTheme());

  protected setTheme(id: ThemeId): void { this.theme.set(id); applyTheme(id); }

  protected unpair(): void {
    this.session.unpair();
    void this.router.navigateByUrl('/pair');
  }
}
