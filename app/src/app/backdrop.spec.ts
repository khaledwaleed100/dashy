import { TestBed } from '@angular/core/testing';
import { Backdrop, Backgrounds, PHOTO_STORE } from './backdrop';
import { loadBg, saveBg, BG_DEFAULT } from './bg-prefs';
import { memoryPhotoStore, type PhotoStore } from './photo-store';

// jsdom has no image decoding or canvas: a fake 2000×1000 picture, half orange and half blue
function stubImages(decodes = true) {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => { if (!decodes) throw new Error('heic'); return { width: 2000, height: 1000, close: () => {} }; }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const { width, height } = this;
    return {
      fillStyle: '', fillRect: () => {}, drawImage: () => {},
      getImageData: () => {
        const d = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < width * height; i++) d.set(i % 2 ? [0x3d, 0x6b, 0xff, 255] : [0xff, 0x8a, 0x3d, 255], i * 4);
        return { data: d };
      },
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback, type?: string) => cb(new Blob(['j'], { type })));
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:photo'), revokeObjectURL: vi.fn() }));
}

describe('Backgrounds', () => {
  let store: PhotoStore;
  const html = document.documentElement;
  beforeEach(() => {
    localStorage.clear(); html.removeAttribute('style'); delete html.dataset['theme'];
    store = memoryPhotoStore();
    TestBed.configureTestingModule({ providers: [{ provide: PHOTO_STORE, useValue: store }] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('adds a photo: stored, shown, light text, photo colours', async () => {
    stubImages();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    await bg.addPhoto(new Blob(['big']));
    expect(await store.get()).not.toBeNull();
    expect(bg.prefs().photo).toBe(true);
    expect(loadBg().photo).toBe(true);
    expect(html.dataset['theme']).toBe('photo');
    expect(html.style.getPropertyValue('--text')).toBe('#eef6ff');
  });

  it("a picture it can't read changes nothing", async () => {
    stubImages(false);
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    await expect(bg.addPhoto(new Blob(['heic']))).rejects.toThrow("Couldn't read that picture. Try a JPEG or PNG.");
    expect(await store.get()).toBeNull();
    expect(bg.prefs()).toEqual(BG_DEFAULT);
    expect(html.dataset['theme']).toBe('sand');
  });

  it('picking a theme turns the photo off but keeps it for later', async () => {
    stubImages();
    const bg = TestBed.inject(Backgrounds);
    await bg.addPhoto(new Blob(['p']));
    bg.pickTheme('violet');
    expect(bg.prefs().photo).toBe(false);
    expect(html.dataset['theme']).toBe('violet');
    expect(bg.photoUrl()).not.toBeNull();
    bg.usePhoto();
    expect(html.dataset['theme']).toBe('photo');
  });

  it('starts on the photo theme when a photo is saved and chosen', async () => {
    stubImages();
    await store.put(new Blob(['p']));
    saveBg({ ...BG_DEFAULT, photo: true });
    await TestBed.inject(Backgrounds).init();
    expect(html.dataset['theme']).toBe('photo');
  });

  it('falls back to the theme when the saved photo is gone', async () => {
    saveBg({ ...BG_DEFAULT, photo: true });
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(bg.prefs().photo).toBe(false);
    expect(html.dataset['theme']).toBe('sand');
  });

  it('remove photo goes back to the theme', async () => {
    stubImages();
    const bg = TestBed.inject(Backgrounds);
    await bg.addPhoto(new Blob(['p']));
    await bg.removePhoto();
    expect(await store.get()).toBeNull();
    expect(bg.photoUrl()).toBeNull();
    expect(html.dataset['theme']).toBe('sand');
  });

  it('the backdrop shows the photo under the darkening and sets the glass blur', async () => {
    stubImages();
    const bg = TestBed.inject(Backgrounds);
    const f = TestBed.createComponent(Backdrop);
    await f.whenStable();
    expect(f.nativeElement.querySelector('img')).toBeNull();
    bg.setBlur(99);
    await bg.addPhoto(new Blob(['p']));
    bg.setDarken(45);
    await f.whenStable();
    expect(f.nativeElement.querySelector('img')?.getAttribute('src')).toBe('blob:photo');
    expect((f.nativeElement.querySelector('.dim') as HTMLElement).style.opacity).toBe('0.45');
    expect(html.style.getPropertyValue('--glass-blur')).toBe('40px');
  });
});
