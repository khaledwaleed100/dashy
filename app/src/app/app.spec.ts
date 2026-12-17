import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(() => localStorage.clear());

  it('shows pairing screen when not paired', async () => {
    const f = TestBed.createComponent(App);
    await f.whenStable();
    expect(f.nativeElement.querySelector('h1')?.textContent).toContain('Pair your laptop');
  });

  it('rejects an invalid pairing code', async () => {
    const f = TestBed.createComponent(App);
    await f.whenStable();
    (f.componentInstance as any).submit('nope');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.err')?.textContent).toContain('not a valid');
  });
});
