import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { routes } from './app.routes';
import { App } from './app';
import { Connection } from './connection';
import { PAIR_MESSAGES } from './pair-probe';
import { CONNECTION } from './session';

describe('App', () => {
  beforeEach(() => { localStorage.clear(); TestBed.configureTestingModule({ providers: [provideRouter(routes)] }); });

  async function open() {
    const f = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/');
    await f.whenStable();
    return f;
  }

  it('shows pairing screen when not paired', async () => {
    const f = await open();
    expect(TestBed.inject(Router).url).toBe('/pair');
    expect(f.nativeElement.querySelector('h1')?.textContent).toContain('Rabtix');
    expect(f.nativeElement.querySelector('app-home-button')).toBeNull();
  });

  it('rejects an invalid pairing code', async () => {
    const f = await open();
    const page = f.nativeElement.querySelector('app-pair-page');
    const area = page.querySelector('textarea') as HTMLTextAreaElement;
    area.value = 'nope';
    (page.querySelector('button.btn') as HTMLButtonElement).click();
    await f.whenStable();
    expect(f.nativeElement.querySelector('.err')?.textContent).toContain('not a valid');
  });

  it('a saved pairing the laptop refuses stays, and says so with a way to scan again', async () => {
    const PAIRING = '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';
    localStorage.setItem('pairing', PAIRING);
    const socks: { onopen?: () => void; onclose?: (e: unknown) => void; send(): void; close(): void }[] = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: CONNECTION, useFactory: () => new Connection(() => { const s = { send() {}, close() {} }; socks.push(s); return s as unknown as WebSocket; }) }],
    });
    const f = await open();
    socks[0].onopen?.();
    socks[0].onclose?.({ code: 1008, reason: 'unauthorized' });
    await f.whenStable();
    expect(TestBed.inject(Router).url).toBe('/home');
    expect(localStorage.getItem('pairing')).toBe(PAIRING);
    expect(f.nativeElement.textContent).toContain(PAIR_MESSAGES.refused);
    expect(f.nativeElement.textContent).not.toContain(PAIR_MESSAGES.unreachable);
    TestBed.inject(CONNECTION).disconnect();
  });

  describe('paired, with the laptop unreachable', () => {
    const PAIRING = '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';
    async function openPaired(url: string) {
      localStorage.setItem('pairing', PAIRING);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideRouter(routes), { provide: CONNECTION, useFactory: () => new Connection(() => ({ send() {}, close() {} }) as unknown as WebSocket) }],
      });
      const f = TestBed.createComponent(App);
      await TestBed.inject(Router).navigateByUrl(url);
      const conn = TestBed.inject(CONNECTION);
      conn.state.set('reconnecting');
      conn.offlineSince.set(0); // unreachable for ages
      f.detectChanges();
      await f.whenStable();
      return f;
    }

    it('the offline notice has its own title (no repeat of the message) and its Scan QR again keeps the saved pairing', async () => {
      const f = await openPaired('/home');
      const notice = f.nativeElement.querySelector('.notice') as HTMLElement;
      expect(notice.querySelector('b')?.textContent).toBe('Laptop not reachable');
      expect(notice.textContent).toContain(PAIR_MESSAGES.unreachable);
      const scan = [...notice.querySelectorAll('button')].find((b) => b.textContent?.includes('Scan QR again')) as HTMLButtonElement;
      scan.click();
      await f.whenStable();
      expect(TestBed.inject(Router).url).toBe('/pair?again=1');
      expect(localStorage.getItem('pairing')).toBe(PAIRING);
    });

    it('re-pairing is a screen of its own: no header, offline notice or house around it', async () => {
      const f = await openPaired('/pair?again=1');
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('app-pair-page .back')).not.toBeNull();
      expect(el.querySelector('header.top')).toBeNull();
      expect(el.querySelector('.notice')).toBeNull();
      expect(el.querySelector('app-home-button')).toBeNull();
      expect(el.querySelector('main')?.classList.contains('page')).toBe(false);
    });

    it('leaving the re-pair screen brings the shell back', async () => {
      const f = await openPaired('/pair?again=1');
      await TestBed.inject(Router).navigateByUrl('/settings');
      f.detectChanges(); await f.whenStable();
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('header.top')).not.toBeNull();
      expect(el.querySelector('app-home-button')).not.toBeNull();
    });
  });

  it('says Home or Away, and away why the laptop is not there', async () => {
    localStorage.setItem('pairing', '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: CONNECTION, useFactory: () => new Connection(() => ({ send() {}, close() {} }) as unknown as WebSocket) }] });
    const f = await open();
    const conn = TestBed.inject(CONNECTION);
    const pill = () => (f.nativeElement as HTMLElement).querySelector('header .pill')!.textContent!.trim();
    conn.state.set('online');
    await f.whenStable(); f.detectChanges();
    expect(pill()).toBe('Home');
    conn.route.set('away');
    f.detectChanges();
    expect(pill()).toBe('Away');
    conn.state.set('reconnecting'); conn.offlineSince.set(0); conn.awayProblem.set('off');
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain(PAIR_MESSAGES.awayOff);
    conn.disconnect();
  });
});
