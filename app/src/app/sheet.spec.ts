import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Sheet, Sheets } from './sheet';

@Component({
  imports: [Sheet],
  template: `<button id="opener">open</button><app-sheet [(open)]="open" title="Background"><button id="inside">x</button><button id="last">y</button></app-sheet>`,
})
class Host {
  open = signal(false);
}

describe('Sheets', () => {
  afterEach(() => document.documentElement.classList.remove('sheet-open'));
  it('closeTop closes the most recently opened sheet', () => {
    const s = new Sheets();
    const a = vi.fn(), b = vi.fn();
    s.register(a);
    s.register(b);
    expect(s.openCount()).toBe(2);
    expect(s.closeTop()).toBe(true);
    expect(b).toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
  });
  it('closeTop is false with nothing open', () => expect(new Sheets().closeTop()).toBe(false));
});

describe('app-sheet', () => {
  async function mount() {
    const f = TestBed.createComponent(Host);
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    await f.whenStable();
    return f;
  }
  const settle = async (f: { detectChanges(): void; whenStable(): Promise<unknown> }) => { f.detectChanges(); await f.whenStable(); f.detectChanges(); };

  it('locks the page while open and unlocks on close', async () => {
    const f = await mount();
    expect(document.documentElement.classList.contains('sheet-open')).toBe(false);
    f.componentInstance.open.set(true);
    await settle(f);
    expect(document.documentElement.classList.contains('sheet-open')).toBe(true);
    expect(f.nativeElement.querySelector('[role="dialog"]').getAttribute('aria-modal')).toBe('true');
    f.componentInstance.open.set(false);
    await settle(f);
    expect(document.documentElement.classList.contains('sheet-open')).toBe(false);
    expect(f.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    f.nativeElement.remove();
  });

  it('closes on Escape and on backdrop tap', async () => {
    const f = await mount();
    f.componentInstance.open.set(true);
    await settle(f);
    f.nativeElement.querySelector('[role="dialog"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(f);
    expect(f.componentInstance.open()).toBe(false);
    f.componentInstance.open.set(true);
    await settle(f);
    f.nativeElement.querySelector('.backdrop').click();
    await settle(f);
    expect(f.componentInstance.open()).toBe(false);
    f.nativeElement.remove();
  });

  it('moves focus in and returns it to the opener', async () => {
    const f = await mount();
    const opener = f.nativeElement.querySelector('#opener') as HTMLElement;
    opener.focus();
    f.componentInstance.open.set(true);
    await settle(f);
    expect(f.nativeElement.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);
    f.componentInstance.open.set(false);
    await settle(f);
    expect(document.activeElement).toBe(opener);
    f.nativeElement.remove();
  });

  it('keeps Tab and Shift+Tab inside the sheet', async () => {
    const f = await mount();
    f.componentInstance.open.set(true);
    await settle(f);
    const dialog = f.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const first = f.nativeElement.querySelector('#inside') as HTMLElement;
    const last = f.nativeElement.querySelector('#last') as HTMLElement;
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    dialog.focus();
    const fromPanel = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    dialog.dispatchEvent(fromPanel);
    expect(document.activeElement).toBe(last);
    f.nativeElement.remove();
  });
});
