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
    expect(f.nativeElement.querySelector('h1')?.textContent).toContain('Dashy');
    expect(f.nativeElement.querySelector('app-dock')).toBeNull();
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

  it('a saved pairing the laptop refuses as old lands on the pair page with the old-code message', async () => {
    localStorage.setItem('pairing', '{"url":"ws://1.2.3.4:8787","token":"t"}');
    const socks: { onopen?: () => void; onclose?: (e: unknown) => void; send(): void; close(): void }[] = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: CONNECTION, useFactory: () => new Connection(() => { const s = { send() {}, close() {} }; socks.push(s); return s as unknown as WebSocket; }) }],
    });
    const f = await open();
    expect(TestBed.inject(Router).url).toBe('/home');
    socks[0].onopen?.();
    socks[0].onclose?.({ code: 1008, reason: 'unauthorized' });
    await f.whenStable();
    expect(TestBed.inject(Router).url).toBe('/pair');
    expect(f.nativeElement.textContent).toContain(PAIR_MESSAGES.badCode);
    expect(f.nativeElement.querySelector('app-dock')).toBeNull();
  });
});
