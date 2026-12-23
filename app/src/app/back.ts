import { App } from '@capacitor/app';
import type { Router } from '@angular/router';
import type { GoHome } from './home-button';
import type { PhoneKeyboard } from './phone-keyboard';
import type { Sheets } from './sheet';

export type BackAction = 'close-sheet' | 'close-keyboard' | 'leave-full-screen' | 'leave-add' | 'settings' | 'home' | 'exit';
/** What is open on top of the page. */
export type OpenNow = { sheet?: boolean; keyboard?: boolean; fullScreen?: boolean };

/** What Android Back should do: first finish what is open, then go Home; on Home and the first pairing it leaves the app. */
export function backAction(url: string, open: OpenNow = {}): BackAction {
  if (open.sheet) return 'close-sheet';
  if (open.keyboard) return 'close-keyboard';
  if (open.fullScreen) return 'leave-full-screen';
  const [path, query = ''] = url.split('#')[0].split('?');
  const has = (key: string) => new URLSearchParams(query).get(key) === '1';
  if (path === '/apps' && has('add')) return 'leave-add';
  if (path === '/pair' && has('again')) return 'settings'; // re-pairing was opened from Settings
  return path === '/home' || path === '/pair' || path === '/' || path === '' ? 'exit' : 'home';
}

export function installBackButton(router: Router, sheets: Sheets, keyboard: PhoneKeyboard, go: GoHome, app: Pick<typeof App, 'addListener' | 'exitApp'> = App): void {
  void app.addListener('backButton', () => {
    if (go.leaving()) return; // already on the way Home
    switch (backAction(router.url, { sheet: sheets.openCount() > 0, keyboard: keyboard.open(), fullScreen: !!document.fullscreenElement })) {
      case 'close-sheet': sheets.closeTop(); break;
      case 'close-keyboard': keyboard.close(); break;
      case 'leave-full-screen': void document.exitFullscreen().catch(() => {}); break;
      case 'leave-add': {
        const url = router.parseUrl(router.url);
        delete url.queryParams['add'];
        void router.navigateByUrl(url, { replaceUrl: true });
        break;
      }
      case 'settings': void router.navigateByUrl('/settings'); break;
      case 'exit': void app.exitApp(); break;
      case 'home': void go.start();
    }
  });
}
