import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ClipboardTab } from './clipboard-tab';
import { SAVE_FILE, type SaveFile } from './save-file';
import { Session } from './session';
import type { ClipItem } from './protocol';

const CLIPS: ClipItem[] = [
  { id: 1, at: Date.now(), from: 'laptop', kind: 'image', image: 'data:image/jpeg;base64,PREVIEW' },
  { id: 2, at: Date.now(), from: 'laptop', kind: 'text', text: 'hello' },
];

function setup() {
  const send = vi.fn();
  const say = vi.fn();
  const session = { conn: { clips: signal(CLIPS), send }, say };
  TestBed.configureTestingModule({ providers: [{ provide: Session, useValue: session }] });
  const fixture = TestBed.createComponent(ClipboardTab);
  fixture.detectChanges();
  const el: HTMLElement = fixture.nativeElement;
  const card = (i: number) => el.querySelectorAll('article')[i] as HTMLElement;
  const btn = (i: number, label: string) => [...card(i).querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  return { fixture, send, say, card, btn };
}

const flush = () => new Promise((r) => setTimeout(r));

describe('ClipboardTab full pictures', () => {
  const write = vi.fn();
  beforeEach(() => {
    write.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('ClipboardItem', class { constructor(public items: unknown) {} });
    Object.defineProperty(navigator, 'clipboard', { value: { write, writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4, height: 4 }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => new Blob(['x'], { type: 'image/png' }) }));
    HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => {} })) as never;
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { cb(new Blob(['png'], { type: 'image/png' })); };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of ['share', 'canShare']) delete (navigator as unknown as Record<string, unknown>)[k]; // or later spec files share instead of downloading
  });

  it('Copy to phone fetches the full picture first and shows the card busy meanwhile', async () => {
    const t = setup();
    let release!: (v: unknown) => void;
    t.send.mockReturnValue(new Promise((r) => (release = r)));
    t.btn(0, 'Copy to phone').click();
    t.fixture.detectChanges();
    expect(t.send).toHaveBeenCalledWith('clip.get', { id: 1 }, 30_000);
    expect(t.card(0).getAttribute('aria-busy')).toBe('true');
    expect(t.btn(0, 'Copy to phone').disabled).toBe(true);
    expect(t.card(1).getAttribute('aria-busy')).not.toBe('true');
    release({ image: 'data:image/png;base64,FULL' });
    await flush();
    t.fixture.detectChanges();
    expect(fetch).toHaveBeenCalledWith('data:image/png;base64,FULL');
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0][0][0] as { items: Record<string, Blob> };
    expect(item.items['image/png'].type).toBe('image/png');
    expect(t.card(0).getAttribute('aria-busy')).not.toBe('true');
    expect(t.say).toHaveBeenCalledWith('Copied to this phone.', false);
  });

  it('Save fetches the full picture and shares it', async () => {
    const t = setup();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    t.send.mockResolvedValue({ image: 'data:image/png;base64,FULL' });
    t.btn(0, 'Save').click();
    await flush();
    expect(t.send).toHaveBeenCalledWith('clip.get', { id: 1 }, 30_000);
    expect(fetch).toHaveBeenCalledWith('data:image/png;base64,FULL');
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('Save shows Saving…, saves once and says where the picture went', async () => {
    let done!: (r: { where: string }) => void;
    const save = vi.fn<SaveFile>(() => new Promise((r) => { done = r; }));
    TestBed.overrideProvider(SAVE_FILE, { useValue: save });
    const t = setup();
    t.send.mockResolvedValue({ image: 'data:image/png;base64,FULL' });
    t.btn(0, 'Save').click();
    await flush();
    t.fixture.detectChanges();
    expect(t.btn(0, 'Saving…').disabled).toBe(true);
    t.btn(0, 'Saving…').click();
    done({ where: 'Documents/Rabtix' });
    await flush();
    t.fixture.detectChanges();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1]).toBe('dashy-1.png');
    expect(t.btn(0, 'Save').disabled).toBe(false);
    expect(t.say).toHaveBeenCalledWith('Saved in Documents/Rabtix', false);
  });

  it('a failed fetch shows the agent message as a red toast and clears the busy state', async () => {
    const t = setup();
    t.send.mockRejectedValue(new Error('That clipboard item is gone.'));
    t.btn(0, 'Copy to phone').click();
    await flush();
    t.fixture.detectChanges();
    expect(t.say).toHaveBeenCalledWith('That clipboard item is gone.', true);
    expect(write).not.toHaveBeenCalled();
    expect(t.card(0).getAttribute('aria-busy')).not.toBe('true');
    expect(t.btn(0, 'Copy to phone').disabled).toBe(false);
  });

  it('text items still copy without a fetch', async () => {
    const t = setup();
    t.btn(1, 'Copy to phone').click();
    await flush();
    expect(t.send).not.toHaveBeenCalled();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('hello');
  });

  it('a failing save is toasted, not silent', async () => {
    const t = setup();
    t.send.mockResolvedValue({ image: 'data:image/png;base64,FULL' });
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    t.btn(0, 'Save').click();
    await flush();
    expect(t.say).toHaveBeenCalledWith("Couldn't save the picture.", true);
  });
});

describe('ClipboardTab links', () => {
  it('a typed web link gets Open on laptop beside Send text; javascript: does not', () => {
    const t = setup();
    const el: HTMLElement = t.fixture.nativeElement;
    const box = el.querySelector('textarea') as HTMLTextAreaElement;
    const open = () => [...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Open on laptop');
    for (const [value, shown] of [['https://example.com', true], ['javascript:alert(1)', false], ['see https://example.com', false]] as const) {
      box.value = value;
      box.dispatchEvent(new Event('input'));
      t.fixture.detectChanges();
      expect(open()).toBe(shown);
    }
  });
});
