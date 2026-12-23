export type SectionId = 'stats' | 'media' | 'youtube' | 'clipboard' | 'files' | 'screen' | 'tasks' | 'apps' | 'remote' | 'touchpad' | 'controls' | 'settings' | 'history';

export const SECTIONS: Record<SectionId, { label: string; path: string }> = {
  stats: { label: 'Stats', path: '/stats' },
  history: { label: 'History', path: '/history' }, // opened from Stats, not a Home card
  media: { label: 'Media', path: '/media' },
  youtube: { label: 'YouTube', path: '/youtube' },
  clipboard: { label: 'Clipboard', path: '/clipboard' },
  files: { label: 'Files', path: '/files' },
  screen: { label: 'Screen', path: '/screen' },
  tasks: { label: 'Tasks', path: '/tasks' },
  apps: { label: 'Apps', path: '/apps' },
  remote: { label: 'Slides', path: '/remote' },
  touchpad: { label: 'Touchpad', path: '/touchpad' },
  controls: { label: 'Controls', path: '/controls' },
  settings: { label: 'Settings', path: '/settings' },
};

export const HOME_GRID: Exclude<SectionId, 'history'>[] = ['stats', 'media', 'youtube', 'clipboard', 'files', 'tasks', 'apps', 'remote', 'touchpad', 'screen', 'controls', 'settings'];
