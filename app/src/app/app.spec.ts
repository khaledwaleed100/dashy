import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { routes } from './app.routes';
import { App } from './app';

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
    (page.querySelector('button.btn') as HTMLButtonElement).click(); // step 1 → 2
    await f.whenStable();
    const area = page.querySelector('textarea') as HTMLTextAreaElement;
    area.value = 'nope';
    (page.querySelector('button.btn') as HTMLButtonElement).click();
    await f.whenStable();
    expect(f.nativeElement.querySelector('.err')?.textContent).toContain('not a valid');
  });
});
