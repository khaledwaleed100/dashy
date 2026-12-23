import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';
import { HOME_GRID, SECTIONS } from './sections';
import { Session } from './session';

function stubSession(paired: boolean) {
  const conn = {
    stats: signal(null), history: signal([]), state: signal('online'), offlineSince: signal(0), features: signal(null),
    clips: signal([]), ytAccount: signal(null), track: signal(null), art: signal(null), lyrics: signal(null),
    send: () => Promise.resolve(null),
  };
  return { paired: signal(paired), pairingId: signal(''), laptopName: () => 'LAPTOP', conn, error: signal(''), notice: signal(null), say: () => {}, run: () => Promise.resolve({ ok: false }), unpair: () => {}, pairFromText: () => false, pairWith: () => {} };
}

async function open(paired: boolean) {
  TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: Session, useValue: stubSession(paired) }] });
  return RouterTestingHarness.create();
}

describe('routes', () => {
  it('sends an unpaired visitor from /stats to /pair', async () => {
    const h = await open(false);
    await h.navigateByUrl('/stats');
    expect(TestBed.inject(Router).url).toBe('/pair');
  });

  it('sends a paired visitor from /pair to /home', async () => {
    const h = await open(true);
    await h.navigateByUrl('/pair');
    expect(TestBed.inject(Router).url).toBe('/home');
  });

  it('lets a paired visitor open /pair?again=1', async () => {
    const h = await open(true);
    await h.navigateByUrl('/pair?again=1');
    expect(TestBed.inject(Router).url).toBe('/pair?again=1');
  });

  it('opens /home by default when paired', async () => {
    const h = await open(true);
    await h.navigateByUrl('/');
    expect(TestBed.inject(Router).url).toBe('/home');
  });

  it('sends unknown paths to /home', async () => {
    const h = await open(true);
    await h.navigateByUrl('/nope');
    expect(TestBed.inject(Router).url).toBe('/home');
  });

  it('HOME_GRID lists twelve cards in the agreed order', () => {
    expect(HOME_GRID).toEqual(['stats', 'media', 'youtube', 'clipboard', 'files', 'tasks', 'apps', 'remote', 'touchpad', 'screen', 'controls', 'settings']);
  });

  it('opens History at /history, which is not a Home card', async () => {
    const h = await open(true);
    await h.navigateByUrl('/history');
    expect(h.routeNativeElement?.querySelector('app-page-head h1')?.textContent).toContain('History');
    expect(HOME_GRID).not.toContain('history');
    await h.navigateByUrl('/stats');
    expect(h.routeNativeElement?.querySelector('a[href="/history"]')?.textContent).toContain('Last 24 hours');
  });

  for (const id of HOME_GRID) {
    it(`lazy-loads the ${id} page`, async () => {
      const h = await open(true);
      await h.navigateByUrl(SECTIONS[id].path);
      expect(h.routeNativeElement?.querySelector('app-page-head h1')?.textContent).toContain(SECTIONS[id].label);
    });
  }
});
