import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PHOTO_STORE } from '../backdrop';
import { DockSlots } from '../dock-prefs';
import { memoryPhotoStore } from '../photo-store';
import { Session } from '../session';
import { applyTheme } from '../themes';
import { SettingsPage } from './settings.page';

describe('Settings', () => {
  let say: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    applyTheme('mint');
    say = vi.fn();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Session, useValue: { say, unpair: () => {} } }, { provide: PHOTO_STORE, useValue: memoryPhotoStore() }] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.classList.remove('sheet-open'); });

  async function open() {
    const f = TestBed.createComponent(SettingsPage);
    await f.whenStable();
    return f;
  }
  const sw = (el: HTMLElement, label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('.switch')].find((b) => b.textContent?.includes(label))!;

  it('refuses a fifth dock section', async () => {
    const f = await open();
    sw(f.nativeElement, 'Stats').click();
    await f.whenStable();
    expect(say).toHaveBeenCalledWith('The dock holds 4. Turn one off first.');
    expect(sw(f.nativeElement, 'Stats').getAttribute('aria-checked')).toBe('false');
  });

  it('swaps a dock section in place and updates the dock at once', async () => {
    const f = await open();
    sw(f.nativeElement, 'YouTube').click();
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Turn on one more');
    expect(TestBed.inject(DockSlots).slots()).toEqual(['media', 'youtube', 'clipboard', 'controls']); // not yet
    sw(f.nativeElement, 'Stats').click();
    await f.whenStable();
    expect(TestBed.inject(DockSlots).slots()).toEqual(['media', 'stats', 'clipboard', 'controls']);
  });

  it("toasts a picture it can't read and keeps the background", async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('heic'); }));
    const f = await open();
    (f.nativeElement.querySelector('.bgbtn') as HTMLButtonElement).click();
    await f.whenStable();
    expect(f.nativeElement.querySelectorAll('.bgs button').length).toBe(5);
    const input = f.nativeElement.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.heic')] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(say).toHaveBeenCalledWith("Couldn't read that picture. Try a JPEG or PNG.", true));
    expect(document.documentElement.dataset['theme']).toBe('mint');
    expect(localStorage.getItem('bg-v1')).toBeNull();
    expect(f.nativeElement.querySelector('.bgs .addp')).not.toBeNull();
  });
});
