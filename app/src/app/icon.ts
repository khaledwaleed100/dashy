import { Component, computed, input } from '@angular/core';
import type { SectionId } from './sections';

/** Drawn like Rabtix's own icon, on 24 x 24: something in outline behind, a pane of clear glass in front, and the theme's colour on the glass. */
export const ICONS: Record<Exclude<SectionId, 'history'>, { back: string; pane: string; fill?: string; line?: string }> = {
  stats: { back: 'M4.1 3h11.8a2.6 2.6 0 0 1 2.6 2.6v6.3a2.6 2.6 0 0 1-2.6 2.6h-11.8a2.6 2.6 0 0 1-2.6-2.6v-6.3a2.6 2.6 0 0 1 2.6-2.6zM1.5 18h7.5', pane: 'M12.8 6.5h6.9a2.8 2.8 0 0 1 2.8 2.8v10.4a2.8 2.8 0 0 1-2.8 2.8h-6.9a2.8 2.8 0 0 1-2.8-2.8v-10.4a2.8 2.8 0 0 1 2.8-2.8z', fill: 'M13.4 14.5h0.4a0.8 0.8 0 0 1 0.8 0.8v3.4a0.8 0.8 0 0 1-0.8 0.8h-0.4a0.8 0.8 0 0 1-0.8-0.8v-3.4a0.8 0.8 0 0 1 0.8-0.8zM16.1 9.5h0.4a0.8 0.8 0 0 1 0.8 0.8v8.4a0.8 0.8 0 0 1-0.8 0.8h-0.4a0.8 0.8 0 0 1-0.8-0.8v-8.4a0.8 0.8 0 0 1 0.8-0.8zM18.8 12h0.4a0.8 0.8 0 0 1 0.8 0.8v5.9a0.8 0.8 0 0 1-0.8 0.8h-0.4a0.8 0.8 0 0 1-0.8-0.8v-5.9a0.8 0.8 0 0 1 0.8-0.8z' },
  media: { back: 'M1.5 8.8a7.3 7.3 0 1 0 14.6 0a7.3 7.3 0 1 0-14.6 0zM7.2 8.8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0z', pane: 'M12.8 8h6.9a2.8 2.8 0 0 1 2.8 2.8v8.9a2.8 2.8 0 0 1-2.8 2.8h-6.9a2.8 2.8 0 0 1-2.8-2.8v-8.9a2.8 2.8 0 0 1 2.8-2.8z', fill: 'M15.2 11.2l4.6-1v2.2l-2.9.65v4.7h-1.7zM12.9 17.9a2 2 0 1 0 4 0a2 2 0 1 0-4 0z' },
  youtube: { back: 'M4.5 3h12.5a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-12.5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3z', pane: 'M8.5 15a7 7 0 1 0 14 0a7 7 0 1 0-14 0z', fill: 'M13.4 11.3v7.4l6-3.7z' },
  clipboard: { back: 'M4.6 4h7.8a2.6 2.6 0 0 1 2.6 2.6v10.3a2.6 2.6 0 0 1-2.6 2.6h-7.8a2.6 2.6 0 0 1-2.6-2.6v-10.3a2.6 2.6 0 0 1 2.6-2.6zM6 4V3.2a1.2 1.2 0 0 1 1.2-1.2h2.6A1.2 1.2 0 0 1 11 3.2V4', pane: 'M11.8 8.5h7.4a2.8 2.8 0 0 1 2.8 2.8v8.4a2.8 2.8 0 0 1-2.8 2.8h-7.4a2.8 2.8 0 0 1-2.8-2.8v-8.4a2.8 2.8 0 0 1 2.8-2.8z', line: 'M12.3 13.3h6.4M12.3 17.6h4' },
  files: { back: 'M1.5 6.4A2.4 2.4 0 0 1 3.9 4h3.8l2.3 2.5h6.1a2.4 2.4 0 0 1 2.4 2.4v7.2a2.4 2.4 0 0 1-2.4 2.4H3.9a2.4 2.4 0 0 1-2.4-2.4z', pane: 'M13.3 8.5h6.4a2.8 2.8 0 0 1 2.8 2.8v8.4a2.8 2.8 0 0 1-2.8 2.8h-6.4a2.8 2.8 0 0 1-2.8-2.8v-8.4a2.8 2.8 0 0 1 2.8-2.8z', line: 'M16.5 19v-6.5M13.7 14.9l2.8-2.8 2.8 2.8' },
  screen: { back: 'M4.1 3h11.8a2.6 2.6 0 0 1 2.6 2.6v6.3a2.6 2.6 0 0 1-2.6 2.6h-11.8a2.6 2.6 0 0 1-2.6-2.6v-6.3a2.6 2.6 0 0 1 2.6-2.6zM1.5 18h7.5', pane: 'M8.6 14.7a7.1 7.1 0 1 0 14.2 0a7.1 7.1 0 1 0-14.2 0z', fill: 'M13.6 14.7a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0z', line: 'M11.4 14.7q4.3-5.6 8.6 0q-4.3 5.6-8.6 0z' },
  tasks: { back: 'M2 4h16M2 10h7.5M2 16h5.5', pane: 'M8.4 14.7a7.1 7.1 0 1 0 14.2 0a7.1 7.1 0 1 0-14.2 0z', line: 'M13 12.2l5 5M18 12.2l-5 5' },
  apps: { back: 'M4 1.8h3a2.2 2.2 0 0 1 2.2 2.2v3a2.2 2.2 0 0 1-2.2 2.2h-3a2.2 2.2 0 0 1-2.2-2.2v-3a2.2 2.2 0 0 1 2.2-2.2zM15.2 1.8h3a2.2 2.2 0 0 1 2.2 2.2v3a2.2 2.2 0 0 1-2.2 2.2h-3a2.2 2.2 0 0 1-2.2-2.2v-3a2.2 2.2 0 0 1 2.2-2.2zM4 13h3a2.2 2.2 0 0 1 2.2 2.2v3a2.2 2.2 0 0 1-2.2 2.2h-3a2.2 2.2 0 0 1-2.2-2.2v-3a2.2 2.2 0 0 1 2.2-2.2z', pane: 'M11.8 8.8h7.7a3 3 0 0 1 3 3v7.7a3 3 0 0 1-3 3h-7.7a3 3 0 0 1-3-3v-7.7a3 3 0 0 1 3-3z', line: 'M15.65 12.4v6.5M12.4 15.65h6.5' },
  remote: { back: 'M4.1 3h13.8a2.6 2.6 0 0 1 2.6 2.6v7.3a2.6 2.6 0 0 1-2.6 2.6h-13.8a2.6 2.6 0 0 1-2.6-2.6v-7.3a2.6 2.6 0 0 1 2.6-2.6zM6 19h4.5', pane: 'M14.8 6.5h4.9a2.8 2.8 0 0 1 2.8 2.8v10.4a2.8 2.8 0 0 1-2.8 2.8h-4.9a2.8 2.8 0 0 1-2.8-2.8v-10.4a2.8 2.8 0 0 1 2.8-2.8z', line: 'M15.7 11.3l3.2 3.2-3.2 3.2' },
  touchpad: { back: 'M4.5 3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-12a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3zM1.5 13.5h7', pane: 'M8.4 14.7a7.1 7.1 0 1 0 14.2 0a7.1 7.1 0 1 0-14.2 0z', fill: 'M12.2 11.2l7.6 3.3-3.4 1.3-1.4 3.5z' },
  controls: { back: 'M2 7h20M2 17h20', pane: 'M3.8 7a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0-8.4 0zM11.8 17a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0-8.4 0z', fill: 'M6.1 7a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM14.1 17a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0z' },
  settings: { back: 'M14.3 7L16.5 7.5L16.5 10.5L14.3 11L14.2 11.4L15.4 13.3L13.3 15.4L11.4 14.2L11 14.3L10.5 16.5L7.5 16.5L7 14.3L6.6 14.2L4.7 15.4L2.6 13.3L3.8 11.4L3.7 11L1.5 10.5L1.5 7.5L3.7 7L3.8 6.6L2.6 4.7L4.7 2.6L6.6 3.8L7 3.7L7.5 1.5L10.5 1.5L11 3.7L11.4 3.8L13.3 2.6L15.4 4.7L14.2 6.6z', pane: 'M8.5 15.5a7 7 0 1 0 14 0a7 7 0 1 0-14 0z', line: 'M12.4 13.6h6.2M12.4 17.4h3.6' },
};

/** A section's icon. The glass only lets the outline show through: no blur, so scrolling costs nothing. */
@Component({
  selector: 'app-icon',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path class="back" [attr.d]="icon().back" />
      <path class="pane" [attr.d]="icon().pane" />
      @if (icon().fill; as d) { <path class="fill" [attr.d]="d" /> }
      @if (icon().line; as d) { <path class="line" [attr.d]="d" /> }
    </svg>`,
  styles: `
    :host { display: block; flex: none; width: 32px; height: 32px; --colour: var(--mint); }
    :host-context(html.photo) { --colour: color-mix(in srgb, var(--mint) 60%, var(--text)); } /* readable on any photo */
    svg { display: block; width: 100%; height: 100%; overflow: visible; stroke-linecap: round; stroke-linejoin: round; }
    .back { fill: color-mix(in srgb, var(--text) 9%, transparent); stroke: color-mix(in srgb, var(--text) 62%, transparent); stroke-width: 1.4; }
    .pane { fill: var(--icon-glass, #3b404fd9); stroke: var(--text); stroke-width: 1.5; }
    .fill { fill: var(--colour); }
    .line { fill: none; stroke: var(--colour); stroke-width: 2; }`,
})
export class Icon {
  readonly name = input.required<keyof typeof ICONS>();
  protected readonly icon = computed(() => ICONS[this.name()]);
}

/** Rabtix's icon without its tile ("Two clear screens"): the laptop, seen through the phone, with an orange R. The same drawing as scripts/make-icons.mjs. */
@Component({
  selector: 'app-logo',
  template: `
    <svg viewBox="0 0 48.7 49.5" aria-hidden="true">
      <path d="M5.1 9.7h32.1a4 4 0 0 1 4 4v18.9a4 4 0 0 1-4 4H5.1a4 4 0 0 1-4-4V13.7a4 4 0 0 1 4-4z" fill="#272a35" stroke="#b1b8ca" stroke-width="2.1" />
      <rect y="39.3" width="24" height="3" rx="1.5" fill="#b1b8ca" />
      <rect x="20.3" y="1" width="27.4" height="47.5" rx="6.5" fill="#3b404f" />
      <path d="M21 9.7h16.2a4 4 0 0 1 4 4v18.9a4 4 0 0 1-4 4H21" fill="none" stroke="#7f8390" stroke-width="2.1" />
      <path d="M23.2 13.6q0-1 1-1h7.3c4.4 0 6.7 2.4 6.7 6.2q0 4.2-3.6 5.9l3.9 9h-5.6l-3.2-8.1h-1.4v8.1h-5.1zM28.3 16.7v4.6h2.2q2.4 0 2.4-2.3t-2.4-2.3z" fill-rule="evenodd" fill="#f0712f" />
      <rect x="20.3" y="1" width="27.4" height="47.5" rx="6.5" fill="none" stroke="#eef5ff" stroke-width="2" />
      <rect x="30.3" y="4.5" width="7.3" height="1.8" rx=".9" fill="#eef5ff" /><rect x="29.4" y="43.4" width="9.2" height="1.8" rx=".9" fill="#eef5ff" />
    </svg>`,
  styles: `:host, svg { display: block; width: 100%; height: 100%; }`,
})
export class Logo {}
