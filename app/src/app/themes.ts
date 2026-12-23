import { setBarStyle } from './system-bars';

export type ThemeId = 'sand' | 'mint' | 'violet' | 'ice';

// Every theme sets every variable (below), so switching can never leave a value from the previous theme behind.
// --mint / --sky are the primary and secondary accents (names kept from the first theme).
export const DARK: Record<string, string> = {
  'color-scheme': 'dark',
  '--text': '#eef6ff', '--dim': '#94a8c0', '--hot': '#fb923c', '--alert': '#fb7185',
  '--glass': 'rgba(255, 255, 255, .06)', '--glass-strong': 'rgba(255, 255, 255, .10)', '--glass-border': 'rgba(255, 255, 255, .14)', '--glass-hi': 'rgba(255, 255, 255, .10)',
  '--shadow': 'rgba(0, 0, 0, .25)', '--track': 'rgba(255, 255, 255, .10)', '--line': 'rgba(255, 255, 255, .09)',
  '--tabbar': 'rgba(14, 20, 32, .98)', '--toast-bg': 'rgba(14, 20, 32, .94)', '--on-btn': '#ffffff', '--blue-edge': '#ffffff59', '--btn-radius': '16px',
  '--icon-near': '#ffffff', '--icon-far': '#59606e', '--icon-edge': '#dfe5ee', '--icon-mark': '#ffffff', // the glass in the icons (icon.ts)
};

export const THEMES: Record<ThemeId, { name: string; vars: Record<string, string> }> = {
  // Light frosted glass: warm cream, orange glow, white translucent cards, charcoal buttons.
  sand: { name: 'Sand glass', vars: {
    'color-scheme': 'light',
    '--ink': '#e8ddd0', '--text': '#2a211a', '--dim': '#5e5147', '--hot': '#c2410c', '--alert': '#b91c1c',
    '--mint': '#d4501b', '--mint-glow': '#d4501b55', '--sky': '#4f7194', '--sky-glow': '#4f719455',
    '--glass': 'rgba(255, 255, 255, .42)', '--glass-strong': 'rgba(255, 255, 255, .64)', '--glass-border': 'rgba(255, 255, 255, .70)', '--glass-hi': 'rgba(255, 255, 255, .75)',
    '--shadow': 'rgba(120, 80, 40, .18)', '--track': 'rgba(42, 33, 26, .10)', '--line': 'rgba(42, 33, 26, .09)',
    '--tabbar': 'rgba(250, 244, 238, .98)', '--toast-bg': 'rgba(255, 255, 255, .94)', '--on-btn': '#ffffff',
    '--blue-top': '#3b332d', '--blue-bot': '#1d1814', '--blue-edge': '#ffffff40', '--btn-glow': '#7a4a2a', '--btn-radius': '16px',
    '--wash1': 'rgba(247, 160, 100, .55)', '--wash2': 'rgba(255, 220, 178, .65)', '--wash3': 'rgba(196, 140, 98, .35)',
    '--icon-near': '#ffffff', '--icon-far': '#fffaf5', '--icon-edge': '#a5806b', '--icon-mark': '#2a211a' } },
  mint: { name: 'Aqua glass', vars: { ...DARK,
    '--ink': '#060b14', '--mint': '#5eead4', '--mint-glow': '#5eead466', '--sky': '#7aa7ff', '--sky-glow': '#7aa7ff66',
    '--blue-top': '#5b8cff', '--blue-bot': '#3b63e8', '--btn-glow': '#4f7cff',
    '--wash1': 'rgba(94, 234, 212, .34)', '--wash2': 'rgba(122, 167, 255, .28)', '--wash3': 'rgba(79, 124, 255, .30)' } },
  violet: { name: 'Violet glass', vars: { ...DARK,
    '--ink': '#090714', '--text': '#f4f0ff', '--dim': '#b4accf', '--mint': '#c4b5fd', '--mint-glow': '#c4b5fd66', '--sky': '#67e8f9', '--sky-glow': '#67e8f966',
    '--blue-top': '#8b6cff', '--blue-bot': '#6a43e0', '--btn-glow': '#7c5cff',
    '--wash1': 'rgba(196, 181, 253, .34)', '--wash2': 'rgba(103, 232, 249, .26)', '--wash3': 'rgba(124, 92, 255, .30)' } },
  ice: { name: 'Frost glass', vars: { ...DARK,
    '--ink': '#060d14', '--text': '#ecf8ff', '--dim': '#8fb0c4', '--hot': '#fbbf24', '--mint': '#8be9fd', '--mint-glow': '#8be9fd66', '--sky': '#fda4af', '--sky-glow': '#fda4af66',
    '--blue-top': '#22b8e0', '--blue-bot': '#0e7fa5', '--btn-glow': '#22b8e0',
    '--wash1': 'rgba(139, 233, 253, .32)', '--wash2': 'rgba(253, 164, 175, .24)', '--wash3': 'rgba(34, 184, 224, .30)' } },
};

// "theme-v2": the old "theme" key was written automatically for everyone, so reusing it would keep the old look
const KEY = 'theme-v2';

export function loadTheme(): ThemeId {
  const t = localStorage.getItem(KEY);
  return t && t in THEMES ? (t as ThemeId) : 'sand';
}

export function applyTheme(id: ThemeId): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(THEMES[id].vars)) root.style.setProperty(k, v);
  root.dataset['theme'] = id;
  root.classList.remove('photo');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEMES[id].vars['--ink']);
  localStorage.setItem(KEY, id);
  // fire and forget: never blocks or breaks tests / the web build
  void setBarStyle(THEMES[id].vars['color-scheme'] === 'light').catch(() => {});
}

// Clear glass over a photo. The tint is a middle slate rather than white, so a card inside a card never gets too light for light text;
// the photo itself is shaded where it is bright (accent.ts, shadeForText).
const PHOTO_GLASS: Record<string, string> = {
  '--ink': '#000000', '--dim': '#f2f6fb', '--hot': '#ffecdb', '--alert': '#ffe9ec',
  '--glass': 'rgba(84, 92, 116, .38)', '--glass-strong': 'rgba(92, 100, 126, .62)', '--glass-border': 'rgba(255, 255, 255, .28)', '--glass-hi': 'rgba(255, 255, 255, .45)',
  '--track': 'rgba(255, 255, 255, .22)', '--tabbar': 'rgba(24, 28, 44, .98)',
};

/**
 * A custom photo behind the glass: light (dark-theme) text and glass, accents from the photo
 * or from the chosen theme. Doesn't change the saved theme, so turning the photo off brings it back.
 */
export function applyPhotoTheme(accents: { mint: string; sky: string } | null, base: ThemeId): void {
  const { mint, sky } = accents ?? { mint: THEMES[base].vars['--mint'], sky: THEMES[base].vars['--sky'] };
  const vars: Record<string, string> = { ...THEMES[base].vars, ...DARK, ...PHOTO_GLASS,
    '--mint': mint, '--mint-glow': mint + '66', '--sky': sky, '--sky-glow': sky + '66' };
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset['theme'] = 'photo';
  root.classList.add('photo'); // styles.scss: text shadow and list fades over a photo
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#000000');
  void setBarStyle(false).catch(() => {});
}
