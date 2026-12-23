import { Component, computed, input } from '@angular/core';
import type { SectionId } from './sections';

/** Drawn like the app's own icon: a solid piece behind, a pane of glass in front of it, sometimes a mark on the glass. 24 x 24. */
export const ICONS: Record<Exclude<SectionId, 'history'>, { back: string; glass: string; mark?: string }> = {
  stats: { back: 'M3.8 12h1.9a1.8 1.8 0 0 1 1.8 1.8v6.4a1.8 1.8 0 0 1-1.8 1.8h-1.9a1.8 1.8 0 0 1-1.8-1.8v-6.4a1.8 1.8 0 0 1 1.8-1.8zM10.3 2h2.4a1.8 1.8 0 0 1 1.8 1.8v16.4a1.8 1.8 0 0 1-1.8 1.8h-2.4a1.8 1.8 0 0 1-1.8-1.8v-16.4a1.8 1.8 0 0 1 1.8-1.8z', glass: 'M14.9 8h4.2a2.4 2.4 0 0 1 2.4 2.4v8.7a2.4 2.4 0 0 1-2.4 2.4h-4.2a2.4 2.4 0 0 1-2.4-2.4v-8.7a2.4 2.4 0 0 1 2.4-2.4z', mark: 'M15 18.2h4' },
  media: { back: 'M8 5.3 20.2 3v13h-2.5V7.3L10.5 8.7V18H8zM2.7 18a3.9 3.9 0 1 0 7.8 0a3.9 3.9 0 1 0-7.8 0z', glass: 'M11.5 16.2a5 5 0 1 0 10 0a5 5 0 1 0-10 0z' },
  youtube: { back: 'M5.4 3.5h10.2a3.4 3.4 0 0 1 3.4 3.4v6.2a3.4 3.4 0 0 1-3.4 3.4h-10.2a3.4 3.4 0 0 1-3.4-3.4v-6.2a3.4 3.4 0 0 1 3.4-3.4z', glass: 'M9.7 15.2a6.3 6.3 0 1 0 12.6 0a6.3 6.3 0 1 0-12.6 0z', mark: 'M14.3 12.3v5.8l4.8-2.9z' },
  clipboard: { back: 'M5.5 4h7a3 3 0 0 1 3 3v9.5a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-9.5a3 3 0 0 1 3-3zM7.199999999999999 2h3.6a1.4 1.4 0 0 1 1.4 1.4v1.2a1.4 1.4 0 0 1-1.4 1.4h-3.6a1.4 1.4 0 0 1-1.4-1.4v-1.2a1.4 1.4 0 0 1 1.4-1.4z', glass: 'M11.8 8.5h6.9a2.8 2.8 0 0 1 2.8 2.8v7.9a2.8 2.8 0 0 1-2.8 2.8h-6.9a2.8 2.8 0 0 1-2.8-2.8v-7.9a2.8 2.8 0 0 1 2.8-2.8z', mark: 'M12.3 13.3h6M12.3 17.2h3.8' },
  files: { back: 'M2 6.5A2.5 2.5 0 0 1 4.5 4h4l2.3 2.5h5.7A2.5 2.5 0 0 1 19 9v7.5a2.5 2.5 0 0 1-2.5 2.5h-12A2.5 2.5 0 0 1 2 16.5z', glass: 'M13.3 9h5.4a2.8 2.8 0 0 1 2.8 2.8v7.4a2.8 2.8 0 0 1-2.8 2.8h-5.4a2.8 2.8 0 0 1-2.8-2.8v-7.4a2.8 2.8 0 0 1 2.8-2.8z', mark: 'M16 18.8v-6M13.5 14.9 16 12.4l2.5 2.5' },
  screen: { back: 'M4.8 3h12.4a2.8 2.8 0 0 1 2.8 2.8v6.9a2.8 2.8 0 0 1-2.8 2.8h-12.4a2.8 2.8 0 0 1-2.8-2.8v-6.9a2.8 2.8 0 0 1 2.8-2.8zM2.3 17h6.9a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-6.9a1.3 1.3 0 0 1-1.3-1.3v-0a1.3 1.3 0 0 1 1.3-1.3z', glass: 'M10 15.2a6.2 6.2 0 1 0 12.4 0a6.2 6.2 0 1 0-12.4 0z', mark: 'M12.9 15.2q3.3-4.2 6.6 0q-3.3 4.2-6.6 0z' },
  tasks: { back: 'M4 3h13a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-0a2 2 0 0 1 2-2zM4 10h9a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-0a2 2 0 0 1 2-2zM4 17h6a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-0a2 2 0 0 1 2-2z', glass: 'M10.7 15.8a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0-11.6 0z', mark: 'M14.5 13.8l4 4M18.5 13.8l-4 4' },
  apps: { back: 'M4.4 2h3.7a2.4 2.4 0 0 1 2.4 2.4v3.7a2.4 2.4 0 0 1-2.4 2.4h-3.7a2.4 2.4 0 0 1-2.4-2.4v-3.7a2.4 2.4 0 0 1 2.4-2.4zM15.4 2h3.7a2.4 2.4 0 0 1 2.4 2.4v3.7a2.4 2.4 0 0 1-2.4 2.4h-3.7a2.4 2.4 0 0 1-2.4-2.4v-3.7a2.4 2.4 0 0 1 2.4-2.4zM4.4 13h3.7a2.4 2.4 0 0 1 2.4 2.4v3.7a2.4 2.4 0 0 1-2.4 2.4h-3.7a2.4 2.4 0 0 1-2.4-2.4v-3.7a2.4 2.4 0 0 1 2.4-2.4z', glass: 'M12.5 9.5h6.5a3 3 0 0 1 3 3v6.5a3 3 0 0 1-3 3h-6.5a3 3 0 0 1-3-3v-6.5a3 3 0 0 1 3-3z', mark: 'M15.75 13v5.5M13 15.75h5.5' },
  remote: { back: 'M4.8 3h13.4a2.8 2.8 0 0 1 2.8 2.8v6.9a2.8 2.8 0 0 1-2.8 2.8h-13.4a2.8 2.8 0 0 1-2.8-2.8v-6.9a2.8 2.8 0 0 1 2.8-2.8zM6.3 17.5h3.4a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-3.4a1.3 1.3 0 0 1-1.3-1.3v-0a1.3 1.3 0 0 1 1.3-1.3z', glass: 'M15.1 8h3.8a2.6 2.6 0 0 1 2.6 2.6v8.8a2.6 2.6 0 0 1-2.6 2.6h-3.8a2.6 2.6 0 0 1-2.6-2.6v-8.8a2.6 2.6 0 0 1 2.6-2.6z', mark: 'M16 12.3l2.7 2.7-2.7 2.7' },
  touchpad: { back: 'M5.2 3.5h11.6a3.2 3.2 0 0 1 3.2 3.2v8.1a3.2 3.2 0 0 1-3.2 3.2h-11.6a3.2 3.2 0 0 1-3.2-3.2v-8.1a3.2 3.2 0 0 1 3.2-3.2z', glass: 'M11.3 8.3l10.2 4.6-4.5 1.7-1.8 4.7z' },
  controls: { back: 'M2.8 5.7h18.4a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-18.4a1.3 1.3 0 0 1-1.3-1.3v-0a1.3 1.3 0 0 1 1.3-1.3zM2.8 15.7h18.4a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-18.4a1.3 1.3 0 0 1-1.3-1.3v-0a1.3 1.3 0 0 1 1.3-1.3z', glass: 'M3.7 7a4.3 4.3 0 1 0 8.6 0a4.3 4.3 0 1 0-8.6 0zM11.7 17a4.3 4.3 0 1 0 8.6 0a4.3 4.3 0 1 0-8.6 0z' },
  settings: { back: 'M15.44 7.4L17.93 7.79L17.93 11.21L15.44 11.6L15.19 12.21L16.67 14.25L14.25 16.67L12.21 15.19L11.6 15.44L11.21 17.93L7.79 17.93L7.4 15.44L6.79 15.19L4.75 16.67L2.33 14.25L3.81 12.21L3.56 11.6L1.07 11.21L1.07 7.79L3.56 7.4L3.81 6.79L2.33 4.75L4.75 2.33L6.79 3.81L7.4 3.56L7.79 1.07L11.21 1.07L11.6 3.56L12.21 3.81L14.25 2.33L16.67 4.75L15.19 6.79z', glass: 'M9.8 15.8a6 6 0 1 0 12 0a6 6 0 1 0-12 0z', mark: 'M13 14.3h5.6M13 17.3h3' },
};
let ids = 0;

/** A section's icon in the theme's colours. The glass is a gradient, not a blur, so scrolling costs nothing. */
@Component({
  selector: 'app-icon',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient [attr.id]="id" x1="0" y1="0" x2="1" y2="1"><stop class="near" /><stop class="far" offset=".62" /></linearGradient></defs>
      <path class="back" [attr.d]="icon().back" />
      <path class="pane" [attr.d]="icon().glass" [attr.fill]="'url(#' + id + ')'" />
      @if (icon().mark; as m) { <path class="mark" [attr.d]="m" /> }
    </svg>`,
  styles: `
    :host { display: block; flex: none; width: 30px; height: 30px; --solid: var(--mint); }
    :host-context(html.photo) { --solid: color-mix(in srgb, var(--mint) 55%, var(--text)); } /* readable on any photo */
    svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .back { fill: var(--solid); }
    .near { stop-color: color-mix(in srgb, var(--solid) 50%, var(--icon-near, #fff)); }
    .far { stop-color: var(--icon-far, #59606e); stop-opacity: .92; }
    .pane { stroke: var(--icon-edge, #dfe5ee); stroke-width: 1; stroke-linejoin: round; }
    .mark { fill: none; stroke: var(--icon-mark, #fff); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }`,
})
export class Icon {
  readonly name = input.required<keyof typeof ICONS>();
  protected readonly icon = computed(() => ICONS[this.name()]);
  protected readonly id = `pane${ids++}`;
}

/** Dashy's icon without its tile: the orange laptop screen seen through a glass phone. The same drawing as scripts/make-icons.mjs. */
@Component({
  selector: 'app-logo',
  template: `
    <svg viewBox="-1 -1 67 63.2" aria-hidden="true">
      <defs>
        <clipPath id="logo-pane"><rect x="29.7" y="12" width="35.2" height="49.2" rx="9.5" /></clipPath>
        <filter id="logo-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" /></filter>
        <linearGradient id="logo-edge" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".9" /><stop offset="1" stop-color="#fff" stop-opacity=".35" /></linearGradient>
      </defs>
      <rect width="53" height="39" rx="9.5" fill="#d9531e" />
      <g clip-path="url(#logo-pane)">
        <rect x="29.7" y="12" width="35.2" height="49.2" fill="#363b48" />
        <rect width="53" height="39" rx="9.5" fill="#f0712f" filter="url(#logo-soft)" />
        <rect x="29.7" y="12" width="35.2" height="49.2" fill="#fff" fill-opacity=".26" />
      </g>
      <rect x="30.4" y="12.7" width="33.8" height="47.8" rx="8.8" fill="none" stroke="url(#logo-edge)" stroke-width="1.5" />
      <rect x="42.3" y="54" width="10" height="2.7" rx="1.35" fill="#fff" />
    </svg>`,
  styles: `:host, svg { display: block; width: 100%; height: 100%; }`,
})
export class Logo {}
