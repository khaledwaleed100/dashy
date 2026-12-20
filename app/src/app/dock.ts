import { Component, ElementRef, OnDestroy, afterNextRender, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { DockSlots } from './dock-prefs';
import { SECTIONS } from './sections';
import { Zoom, navDirection, setNav } from './motion';

const HOME_ICON = 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z';

@Component({
  selector: 'app-dock',
  imports: [RouterLink],
  template: `
    <nav class="dock" aria-label="Sections">
      <span class="hl" [class.none]="active() < 0" [style.--i]="Math.max(active(), 0)" aria-hidden="true"></span>
      @for (s of slots(); track s.path; let i = $index) {
        <a [routerLink]="s.path" [attr.aria-current]="active() === i ? 'page' : null" [class.on]="active() === i" (click)="go(i)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="s.icon" /></svg>
          <span>{{ s.label }}</span>
        </a>
      }
    </nav>`,
})
export class Dock implements OnDestroy {
  protected readonly Math = Math;
  private readonly router = inject(Router);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly url = signal(this.router.url);
  private readonly ids = inject(DockSlots).slots;
  protected readonly slots = computed(() => [
    { path: '/home', label: 'Home', icon: HOME_ICON },
    ...this.ids().map((id) => SECTIONS[id]),
  ]);
  protected readonly active = computed(() => {
    const u = this.url().split(/[?#]/)[0];
    return this.slots().findIndex((s) => u === s.path || u.startsWith(s.path + '/'));
  });
  private readonly sub = this.router.events.subscribe((e) => { if (e instanceof NavigationEnd) this.url.set(e.urlAfterRedirects); });
  private ro?: ResizeObserver;
  private readonly zoom = inject(Zoom).from;

  /** Slide in the direction of the tapped slot; the dock never zooms a card. */
  protected go(i: number): void {
    setNav(navDirection(this.active(), i));
    this.zoom.set(null);
  }

  constructor() {
    afterNextRender(() => {
      const nav = this.el.nativeElement.querySelector('.dock') as HTMLElement | null;
      if (!nav || typeof ResizeObserver === 'undefined') return;
      const publish = () => document.documentElement.style.setProperty('--dock-h', `${nav.offsetHeight}px`);
      publish();
      this.ro = new ResizeObserver(publish);
      this.ro.observe(nav);
    });
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    this.ro?.disconnect();
    document.documentElement.style.removeProperty('--dock-h');
  }
}
