import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GoHome } from './home-button';
import { SECTIONS, type SectionId } from './sections';

@Component({
  selector: 'app-page-head',
  imports: [RouterLink],
  template: `
    <a class="back" routerLink="/home" aria-label="Back to Home" (click)="back($event)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z" /></svg>
    </a>
    <h1>{{ label() }}</h1>
    <ng-content />`,
  styles: `
    :host { display: flex; align-items: center; gap: var(--s2); margin-bottom: var(--s3); }
    .back { width: 48px; height: 48px; display: grid; place-items: center; border-radius: 16px; color: var(--text); margin-left: calc(var(--s3) * -1);
      svg { width: 28px; height: 28px; fill: currentColor; }
      &:active { background: var(--glass-strong); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    h1 { margin: 0; font: 600 26px/1 Barlow, sans-serif; letter-spacing: -.01em; }`,
})
export class PageHead {
  readonly section = input.required<SectionId>();
  protected readonly label = computed(() => SECTIONS[this.section()].label);
  private readonly go = inject(GoHome);
  protected back(e: Event): void { e.preventDefault(); void this.go.start(); }
}
