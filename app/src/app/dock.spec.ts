import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Dock } from './dock';
import { DockSlots } from './dock-prefs';

@Component({ template: '' })
class Blank {}

describe('Dock', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(['home', 'media', 'youtube', 'clipboard', 'controls', 'settings', 'stats'].map((path) => ({ path, component: Blank })))],
    });
  });

  async function at(url: string) {
    const f = TestBed.createComponent(Dock);
    await TestBed.inject(Router).navigateByUrl(url);
    f.detectChanges();
    await f.whenStable();
    return f.nativeElement as HTMLElement;
  }

  it('shows Home plus the four chosen sections', async () => {
    const el = await at('/home');
    const links = [...el.querySelectorAll('a')];
    expect(links.map((a) => a.textContent!.trim())).toEqual(['Home', 'Media', 'YouTube', 'Clipboard', 'Controls']);
    expect(links[0].getAttribute('aria-current')).toBe('page');
  });
  it('marks the current section and moves the pill', async () => {
    const el = await at('/youtube');
    const cur = el.querySelectorAll('a[aria-current="page"]');
    expect(cur.length).toBe(1);
    expect(cur[0].textContent).toContain('YouTube');
    expect((el.querySelector('.hl') as HTMLElement).style.getPropertyValue('--i')).toBe('2');
  });
  it('marks nothing for pages outside the dock', async () => {
    for (const u of ['/settings', '/stats']) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter(['settings', 'stats'].map((path) => ({ path, component: Blank })))] });
      const el = await at(u);
      expect(el.querySelector('[aria-current]')).toBeNull();
    }
  });
  it('re-renders its links after DockSlots.set without a reload', async () => {
    const fx = TestBed.createComponent(Dock);
    await TestBed.inject(Router).navigateByUrl('/home');
    fx.detectChanges();
    const labels = () => [...(fx.nativeElement as HTMLElement).querySelectorAll('a')].map((a) => a.textContent!.trim());
    expect(labels()[1]).toBe('Media');
    expect(TestBed.inject(DockSlots).set(['stats', 'media', 'clipboard', 'controls'])).toBe(true);
    fx.detectChanges();
    expect(labels()).toEqual(['Home', 'Stats', 'Media', 'Clipboard', 'Controls']);
  });
});
