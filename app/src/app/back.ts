import { App } from '@capacitor/app';
import type { Router } from '@angular/router';
import type { Sheets } from './sheet';
import { setNav } from './motion';

export type BackAction = 'close-sheet' | 'exit' | 'back';

/** What Android Back should do: close a sheet first, exit from Home or the first-time pair screen, else go back a page. */
export function backAction(url: string, sheetOpen: boolean): BackAction {
  if (sheetOpen) return 'close-sheet';
  const [path, query = ''] = url.split('#')[0].split('?');
  if (path === '/pair' && new URLSearchParams(query).get('again') === '1') return 'back'; // re-pairing was opened from Settings: Back returns there
  return path === '/home' || path === '/pair' || path === '/' || path === '' ? 'exit' : 'back';
}

export function installBackButton(router: Router, sheets: Sheets, app: Pick<typeof App, 'addListener' | 'exitApp'> = App): void {
  void app.addListener('backButton', () => {
    const action = backAction(router.url, sheets.openCount() > 0);
    if (action === 'close-sheet') sheets.closeTop();
    else if (action === 'exit') void app.exitApp();
    else { setNav('back'); history.back(); }
  });
}
