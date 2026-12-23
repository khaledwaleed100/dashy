import { Component, inject } from '@angular/core';
import { Router, type CanMatchFn, type Routes } from '@angular/router';
import { Session } from './session';

export const pairedGuard: CanMatchFn = () => inject(Session).paired() || inject(Router).createUrlTree(['/pair']);
/** /pair for new pairings; a paired user may open it only as /pair?again=1 (re-pair from Settings). */
export const pairGuard: CanMatchFn = () => {
  const router = inject(Router);
  const nav = router.getCurrentNavigation();
  const again = (nav?.finalUrl ?? nav?.extractedUrl)?.queryParams['again'] === '1';
  return !inject(Session).paired() || again || router.createUrlTree(['/home']);
};

/** Home itself is drawn by the app shell (app.html), so that it can already be there behind a page that is leaving. */
@Component({ selector: 'app-home-spot', template: '' })
export class HomeSpot {}

export const routes: Routes = [
  { path: 'pair', canMatch: [pairGuard], loadComponent: () => import('./pages/pair.page').then((m) => m.PairPage) },
  {
    path: '',
    canMatch: [pairedGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'home' },
      { path: 'home', component: HomeSpot },
      { path: 'stats', loadComponent: () => import('./pages/stats.page').then((m) => m.StatsPage) },
      { path: 'history', loadComponent: () => import('./pages/history.page').then((m) => m.HistoryPage) },
      { path: 'media', loadComponent: () => import('./pages/media.page').then((m) => m.MediaPage) },
      { path: 'youtube', loadComponent: () => import('./pages/youtube.page').then((m) => m.YoutubePage) },
      { path: 'clipboard', loadComponent: () => import('./pages/clipboard.page').then((m) => m.ClipboardPage) },
      { path: 'files', loadComponent: () => import('./pages/files.page').then((m) => m.FilesPage) },
      { path: 'screen', loadComponent: () => import('./pages/screen.page').then((m) => m.ScreenPage) },
      { path: 'tasks', loadComponent: () => import('./pages/tasks.page').then((m) => m.TasksPage) },
      { path: 'apps', loadComponent: () => import('./pages/apps.page').then((m) => m.AppsPage) },
      { path: 'remote', loadComponent: () => import('./pages/remote.page').then((m) => m.RemotePage) },
      { path: 'touchpad', loadComponent: () => import('./pages/touchpad.page').then((m) => m.TouchpadPage) },
      { path: 'controls', loadComponent: () => import('./pages/controls.page').then((m) => m.ControlsPage) },
      { path: 'settings', loadComponent: () => import('./pages/settings.page').then((m) => m.SettingsPage) },
      { path: '**', redirectTo: 'home' },
    ],
  },
  { path: '**', redirectTo: 'pair' },
];
