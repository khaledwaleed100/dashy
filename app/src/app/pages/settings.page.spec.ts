import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { PHOTO_STORE } from '../backdrop';
import { memoryPhotoStore } from '../photo-store';
import { Session } from '../session';
import { fakeConn } from '../watch.fake';
import { applyTheme } from '../themes';
import { SettingsPage } from './settings.page';

describe('Settings', () => {
  let say: ReturnType<typeof vi.fn>;
  let unpair: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    applyTheme('mint');
    say = vi.fn();
    unpair = vi.fn();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Session, useValue: { say, unpair, laptopName: () => 'LAPTOP', pairingId: () => 'p', conn: fakeConn() } }, { provide: PHOTO_STORE, useValue: memoryPhotoStore() }] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.classList.remove('sheet-open'); });

  async function open() {
    const f = TestBed.createComponent(SettingsPage);
    await f.whenStable();
    return f;
  }

  it('has no Dock choice any more, and a saved one does no harm', async () => {
    localStorage.setItem('dock-v1', '["stats","media","tasks","apps"]');
    const f = await open();
    expect(f.nativeElement.textContent).not.toContain('Dock');
    expect(f.nativeElement.textContent).toContain('Appearance');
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

  it('About shows the reply time: a dash first, then the median of the last 10 pings', async () => {
    vi.useFakeTimers();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const waits = [900, 900, 30, 10, 20, 50, 40, 60, 80, 70, 100, 90]; // the first two fall out of the last 10
    let i = 0;
    const conn = TestBed.inject(Session).conn;
    conn.send = vi.fn(async (cmd: string) => { if (cmd === 'alerts.get') now += waits[i++] ?? 55; return {}; }) as typeof conn.send;
    conn.state.set('online');
    const f = TestBed.createComponent(SettingsPage);
    const line = () => (f.nativeElement.querySelector('.reply') as HTMLElement).textContent!.trim();
    f.detectChanges();
    expect(line()).toBe('Reply time: —');
    for (let n = 0; n < 20 && i < waits.length; n++) await vi.advanceTimersByTimeAsync(1000);
    f.detectChanges();
    expect(line()).toBe('Reply time: 55 ms');
    f.destroy();
    vi.useRealTimers();
  });

  it('has the Alerts and start-up cards', async () => {
    const f = await open();
    expect(f.nativeElement.querySelector('app-alerts-card')).not.toBeNull();
    expect(f.nativeElement.querySelector('app-startup-card')).not.toBeNull();
  });

  it('shows the laptop name and address', async () => {
    localStorage.setItem('pairing', '{"url":"ws://192.168.1.20:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
    const f = await open();
    const text = f.nativeElement.textContent;
    expect(text).toContain('Pairing');
    expect(text).toContain('LAPTOP');
    expect(text).toContain('192.168.1.20:8787');
  });

  it('shows a dash when the saved pairing cannot be read', async () => {
    localStorage.setItem('pairing', 'garbage');
    const f = await open();
    expect(f.nativeElement.querySelector('.addr').textContent).toBe('—');
  });

  it('Re-pair opens the pair screen without forgetting the current pairing', async () => {
    const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const f = await open();
    const b = [...f.nativeElement.querySelectorAll('button')].find((x) => (x as HTMLElement).textContent?.includes('Re-pair')) as HTMLButtonElement;
    b.click();
    expect(nav).toHaveBeenCalledWith('/pair?again=1');
    expect(unpair).not.toHaveBeenCalled();
  });

  it('Unpair this laptop forgets the pairing', async () => {
    const f = await open();
    const b = [...f.nativeElement.querySelectorAll('button')].find((x) => (x as HTMLElement).textContent?.includes('Unpair this laptop')) as HTMLButtonElement;
    b.click();
    expect(unpair).toHaveBeenCalled();
  });
});
