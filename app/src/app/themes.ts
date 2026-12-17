export type ThemeId = 'mint' | 'violet' | 'ice';

// --mint / --sky are the primary and secondary accents (names kept from the first theme).
export const THEMES: Record<ThemeId, { name: string; vars: Record<string, string> }> = {
  mint: { name: 'Aqua glass', vars: {
    '--ink': '#060b14', '--mint': '#5eead4', '--mint-glow': '#5eead466', '--sky': '#7aa7ff', '--sky-glow': '#7aa7ff66',
    '--text': '#eef6ff', '--dim': '#94a8c0', '--hot': '#fb923c', '--alert': '#fb7185',
    '--blue-top': '#5b8cff', '--blue-bot': '#3b63e8', '--blue-edge': '#ffffff59', '--btn-glow': '#4f7cff', '--btn-radius': '16px' } },
  violet: { name: 'Violet glass', vars: {
    '--ink': '#090714', '--mint': '#c4b5fd', '--mint-glow': '#c4b5fd66', '--sky': '#67e8f9', '--sky-glow': '#67e8f966',
    '--text': '#f4f0ff', '--dim': '#a79fc4', '--hot': '#fb923c', '--alert': '#fb7185',
    '--blue-top': '#8b6cff', '--blue-bot': '#6a43e0', '--blue-edge': '#ffffff59', '--btn-glow': '#7c5cff', '--btn-radius': '16px' } },
  ice: { name: 'Frost glass', vars: {
    '--ink': '#060d14', '--mint': '#8be9fd', '--mint-glow': '#8be9fd66', '--sky': '#fda4af', '--sky-glow': '#fda4af66',
    '--text': '#ecf8ff', '--dim': '#8fb0c4', '--hot': '#fbbf24', '--alert': '#fb7185',
    '--blue-top': '#22b8e0', '--blue-bot': '#0e7fa5', '--blue-edge': '#ffffff59', '--btn-glow': '#22b8e0', '--btn-radius': '16px' } },
};

const KEY = 'theme';

export function loadTheme(): ThemeId {
  const t = localStorage.getItem(KEY);
  return t && t in THEMES ? (t as ThemeId) : 'mint';
}

export function applyTheme(id: ThemeId): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(THEMES[id].vars)) root.style.setProperty(k, v);
  root.dataset['theme'] = id;
  localStorage.setItem(KEY, id);
}
