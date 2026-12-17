export type ThemeId = 'mint' | 'violet' | 'ice';

// --mint / --sky are the primary and secondary accents (names kept from the first theme).
export const THEMES: Record<ThemeId, { name: string; vars: Record<string, string> }> = {
  mint: { name: 'Mint Matrix', vars: {
    '--ink': '#04100c', '--panel': '#08170f', '--track': '#0f211b', '--line': '#12261f',
    '--mint': '#2dffb2', '--mint-glow': '#2dffb2aa', '--sky': '#4db8ff', '--sky-glow': '#4db8ffaa',
    '--text': '#e8fff6', '--dim': '#85a196', '--hot': '#ff8a3d', '--alert': '#ff4466',
    '--blue-top': '#3558ff', '--blue-bot': '#1a30d8', '--blue-edge': '#6b86ff', '--btn-glow': '#2a4bff', '--btn-radius': '16px' } },
  violet: { name: 'Ultraviolet', vars: {
    '--ink': '#0a0612', '--panel': '#120b20', '--track': '#1a1230', '--line': '#1f1638',
    '--mint': '#b388ff', '--mint-glow': '#b388ffaa', '--sky': '#3df2e0', '--sky-glow': '#3df2e0aa',
    '--text': '#f2ecff', '--dim': '#9288ad', '--hot': '#ff9a3d', '--alert': '#ff4d7a',
    '--blue-top': '#7a4dff', '--blue-bot': '#4f28c9', '--blue-edge': '#b99dff', '--btn-glow': '#7c4dff', '--btn-radius': '16px' } },
  ice: { name: 'Ice and Rose', vars: {
    '--ink': '#060a12', '--panel': '#0b1220', '--track': '#121a2a', '--line': '#162033',
    '--mint': '#7ce7ff', '--mint-glow': '#7ce7ffaa', '--sky': '#ff6fa5', '--sky-glow': '#ff6fa5aa',
    '--text': '#eaf4ff', '--dim': '#8795ae', '--hot': '#ffb020', '--alert': '#ff4455',
    '--blue-top': '#1498c9', '--blue-bot': '#08627f', '--blue-edge': '#7ce7ff', '--btn-glow': '#1fb3e6', '--btn-radius': '16px' } },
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
