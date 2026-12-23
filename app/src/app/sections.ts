export type SectionId = 'stats' | 'media' | 'youtube' | 'clipboard' | 'files' | 'screen' | 'tasks' | 'apps' | 'remote' | 'touchpad' | 'controls' | 'settings' | 'history';

export const SECTIONS: Record<SectionId, { label: string; icon: string; path: string }> = {
  stats: { label: 'Stats', icon: 'M4 13h6V4H4v9zm0 7h6v-5H4v5zm8 0h8v-9h-8v9zm0-16v5h8V4h-8z', path: '/stats' },
  history: { label: 'History', icon: 'M4 13h6V4H4v9zm0 7h6v-5H4v5zm8 0h8v-9h-8v9zm0-16v5h8V4h-8z', path: '/history' }, // opened from Stats, not a Home card
  media: { label: 'Media', icon: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z', path: '/media' },
  youtube: { label: 'YouTube', icon: 'M8 5v14l11-7L8 5z', path: '/youtube' },
  clipboard: { label: 'Clipboard', icon: 'M16 4h-1.18A3 3 0 0 0 12 2a3 3 0 0 0-2.82 2H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-4 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2z', path: '/clipboard' },
  files: { label: 'Files', icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm-1 7V3.5L18.5 9H13zm-1 3 3 3.5h-2V19h-2v-3.5H9L12 12z', path: '/files' },
  screen: { label: 'Screen', icon: 'M12 4.5C7 4.5 2.7 7.6 1 12c1.7 4.4 6 7.5 11 7.5s9.3-3.1 11-7.5c-1.7-4.4-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', path: '/screen' },
  tasks: { label: 'Tasks', icon: 'M3 3h18v4H3V3zm0 7h18v4H3v-4zm0 7h18v4H3v-4z', path: '/tasks' },
  apps: { label: 'Apps', icon: 'M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 0h6v6h-6v-6z', path: '/apps' },
  remote: { label: 'Slides', icon: 'M21 3H3a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7v2H8v2h8v-2h-2v-2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 13H3V5h18v11zM9 7v7l6-3.5L9 7z', path: '/remote' },
  touchpad: { label: 'Touchpad', icon: 'M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 12H4V7h16v10zM12 13l-4 4h8l-4-4z', path: '/touchpad' },
  controls: { label: 'Controls', icon: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z', path: '/controls' },
  settings: { label: 'Settings', icon: 'M19.14 12.94a7.07 7.07 0 0 0 .06-.94c0-.32-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54a7 7 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.6.22L2.65 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.6.22l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54c.04.24.25.42.5.42h3.84c.25 0 .46-.18.5-.42l.36-2.54a7 7 0 0 0 1.62-.94l2.39.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z', path: '/settings' },
};

export const HOME_GRID: SectionId[] = ['stats', 'media', 'youtube', 'clipboard', 'files', 'tasks', 'apps', 'remote', 'touchpad', 'screen', 'controls', 'settings'];
