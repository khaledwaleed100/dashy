import { TestBed } from '@angular/core/testing';
import { Backdrop, Backgrounds, PHOTO_STORE } from './backdrop';
import { BLUR_PHOTO } from './blur-photo';
import { loadBg, saveBg, BG_DEFAULT } from './bg-prefs';
import { memoryPhotoStore, type PhotoStore } from './photo-store';
import { THEMES, applyTheme } from './themes';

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
  let blur: ReturnType<typeof vi.fn<(b: Blob, px: number, darken?: number) => Promise<Blob>>>;
  const html = document.documentElement;
  beforeEach(() => {
    localStorage.clear(); html.removeAttribute('style'); delete html.dataset['theme'];
    store = memoryPhotoStore();
    blur = vi.fn(async (_b: Blob, px: number) => new Blob([`blurred ${px}`]));
    TestBed.configureTestingModule({ providers: [{ provide: PHOTO_STORE, useValue: store }, { provide: BLUR_PHOTO, useValue: blur }] });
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

  it('a storage error at startup shows the plain theme for this launch but keeps the chosen photo', async () => {
    saveBg({ ...BG_DEFAULT, photo: true });
    vi.spyOn(store, 'get').mockRejectedValue(new Error('idb busy'));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(bg.photoShown()).toBe(false);
    expect(html.dataset['theme']).toBe('sand');
    expect(bg.prefs().photo).toBe(true);
    expect(loadBg().photo).toBe(true);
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

  it('the backdrop shows the blurred copy under the darkening', async () => {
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
    expect((f.nativeElement.querySelector('.dim') as HTMLElement).style.opacity).toBe('0.21'); // on top of the 30 already in the copy: 45 in all
    expect(blur).toHaveBeenLastCalledWith(expect.any(Blob), 40, 30);
  });

  it('with a chosen photo, starts in the photo theme before the photo has loaded, and shows it before its colours are ready', async () => {
    stubImages();
    let release!: (b: Blob) => void;
    const slow: PhotoStore = { get: () => new Promise((r) => (release = r)), put: async () => {}, blurred: async () => null, putBlurred: async () => {}, clear: async () => {} };
    TestBed.overrideProvider(PHOTO_STORE, { useValue: slow });
    saveBg({ ...BG_DEFAULT, photo: true });
    applyTheme('sand');
    const bg = TestBed.inject(Backgrounds);
    const done = bg.init();
    expect(html.dataset['theme']).toBe('photo');                 // no light Sand flash
    expect(html.style.getPropertyValue('--text')).toBe('#eef6ff');
    let decoded!: () => void;
    const gate = new Promise<void>((r) => (decoded = r));
    const bmp = createImageBitmap as unknown as ReturnType<typeof vi.fn>;
    bmp.mockImplementation(async () => { await gate; return { width: 2000, height: 1000, close: () => {} }; });
    release(new Blob(['p']));
    await vi.waitFor(() => expect(bg.photoUrl()).toBe('blob:photo')); // shown while the colours are still being worked out
    decoded();
    await done;
    expect(html.style.getPropertyValue('--mint')).not.toBe(THEMES.sand.vars['--mint']); // photo colours applied once ready
  });

  // Each blob gets its own URL, so a test can tell which picture is on screen.
  function namedUrls() {
    const made: Blob[] = [], freed: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => { made.push(b); return `blob:${made.length - 1}`; }),
      revokeObjectURL: vi.fn((u: string) => { freed.push(u); }),
    }));
    const shown = async (bg: Backgrounds) => { const u = bg.backdropUrl(); return u ? made[Number(u.slice(5))].text() : null; };
    return { shown, freed, made };
  }
  const saved = async (px = 24) => { await store.put(new Blob(['photo'])); saveBg({ ...BG_DEFAULT, photo: true, blur: px }); };

  it('a photo saved by an older version gets its blurred copy at start, and keeps the photo', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(blur).toHaveBeenCalledTimes(1);
    expect(await shown(bg)).toBe('blurred 24');
    expect(await (await store.blurred())!.blob.text()).toBe('blurred 24');
    expect(await (await store.get())!.text()).toBe('photo');
  });

  it('the next start uses the stored copy without blurring again; one made for another blur is replaced', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    await store.putBlurred({ blob: new Blob(['kept']), px: 24, darken: 30 });
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(blur).not.toHaveBeenCalled();
    expect(await shown(bg)).toBe('kept');
    saveBg({ ...BG_DEFAULT, photo: true, blur: 10 }); // the app closed between the slider and the new copy
    TestBed.resetTestingModule().configureTestingModule({ providers: [{ provide: PHOTO_STORE, useValue: store }, { provide: BLUR_PHOTO, useValue: blur }] });
    const again = TestBed.inject(Backgrounds);
    await again.init();
    expect(await shown(again)).toBe('blurred 10');
  });

  it('dragging the blur slider makes no copy until it is released, then exactly one', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    blur.mockClear();
    for (const px of [23, 20, 16, 12]) bg.setBlur(px);
    await Promise.resolve();
    expect(blur).not.toHaveBeenCalled();
    expect(bg.prefs().blur).toBe(12);
    await bg.sliderReleased();
    expect(blur).toHaveBeenCalledTimes(1);
    expect(await shown(bg)).toBe('blurred 12');
    await bg.sliderReleased(); // released where it already was
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it('blur 0 shows the photo unblurred, shaded for text', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    blur.mockClear();
    bg.setBlur(0);
    await bg.sliderReleased();
    expect(blur).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 0, 30);
    expect(await shown(bg)).toBe('blurred 0');
  });

  it('Darken shows at once while it moves and is worked into one new copy on release', async () => {
    stubImages();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    blur.mockClear();
    bg.setDarken(50); bg.setDarken(60);
    expect(bg.dim()).toBeCloseTo(1 - 0.4 / 0.7, 1);
    expect(blur).not.toHaveBeenCalled();
    await bg.sliderReleased();
    expect(blur).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 24, 60);
    expect(bg.dim()).toBe(0);
    expect((await store.blurred())!.darken).toBe(60);
  });

  it('a failed blur falls back to the plain photo and loses nothing', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    blur.mockRejectedValue(new Error('no memory'));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(await shown(bg)).toBe('photo');
    expect(bg.dim()).toBeGreaterThanOrEqual(0.58); // the plain photo may be white: dark enough for text
    expect(bg.photoShown()).toBe(true);
    expect(await store.get()).not.toBeNull();
    expect(await store.blurred()).toBeNull();
  });

  it("a saved photo that can't be decoded still opens the app and stays saved", async () => {
    stubImages(false); namedUrls();
    await saved();
    blur.mockRejectedValue(new Error('bad picture'));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(html.dataset['theme']).toBe('photo');
    expect(await store.get()).not.toBeNull();
    expect(loadBg().photo).toBe(true);
  });

  it('a slow older copy never replaces a newer one, on screen or in storage', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    let slow!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    bg.setBlur(30); const older = bg.sliderReleased();
    bg.setBlur(10); await bg.sliderReleased();
    slow(new Blob(['old 30'])); await older;
    expect(await shown(bg)).toBe('blurred 10');
    expect((await store.blurred())!.px).toBe(10);
  });

  it('a copy of the old photo that finishes after a new photo was chosen is dropped', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    let slow!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    bg.setBlur(30); const older = bg.sliderReleased();
    blur.mockResolvedValue(new Blob(['new photo, blurred']));
    await bg.addPhoto(new Blob(['new']));
    slow(new Blob(['old photo, blurred'])); await older;
    expect(await shown(bg)).toBe('new photo, blurred');
    expect(await (await store.blurred())!.blob.text()).toBe('new photo, blurred');
  });

  it('removing the photo removes the copy too, even one still being made', async () => {
    stubImages(); const { freed, made } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    let slow!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    bg.setBlur(30); const late = bg.sliderReleased();
    await bg.removePhoto();
    slow(new Blob(['late'])); await late;
    expect(await store.get()).toBeNull();
    expect(await store.blurred()).toBeNull();
    expect(bg.backdropUrl()).toBeNull();
    expect(freed.length).toBe(made.length); // nothing left in memory
  });

  it('a photo that could not be saved leaves the old one, blurred, in place', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    vi.spyOn(store, 'put').mockRejectedValue(new Error('full'));
    await expect(bg.addPhoto(new Blob(['new']))).rejects.toThrow("Couldn't save that picture. Try again.");
    expect(await shown(bg)).toBe('blurred 24');
    expect((await store.blurred())!.px).toBe(24);
  });

  it('the first start after the update never shows the photo too bright for text', async () => {
    stubImages(); const { shown } = namedUrls();
    await saved(); let ready!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (ready = r)));
    const bg = TestBed.inject(Backgrounds);
    const done = bg.init();
    await vi.waitFor(() => expect(bg.backdropUrl()).not.toBeNull());
    expect(await shown(bg)).toBe('photo');
    expect(bg.dim()).toBeGreaterThanOrEqual(0.58);
    await vi.waitFor(() => expect(blur).toHaveBeenCalled());
    ready(new Blob(['copy'])); await done;
    expect(await shown(bg)).toBe('copy');
    expect(bg.dim()).toBe(0);
  });

  it("a stored copy that can't be read is made again, and the photo shows", async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    vi.spyOn(store, 'blurred').mockRejectedValueOnce(new Error('read error'));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    expect(bg.photoShown()).toBe(true);
    expect(await shown(bg)).toBe('blurred 24');
    expect(await (await store.blurred())!.blob.text()).toBe('blurred 24');
  });

  it("a stored copy that can't be drawn is made again once; if that fails too, the photo itself shows", async () => {
    stubImages(); const { shown } = namedUrls();
    await saved();
    await store.putBlurred({ blob: new Blob(['broken']), px: 24, darken: 30 });
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    const f = TestBed.createComponent(Backdrop);
    await f.whenStable();
    const fail = async () => { f.nativeElement.querySelector('img').dispatchEvent(new Event('error')); await new Promise((r) => setTimeout(r, 10)); await f.whenStable(); };
    await fail();
    expect(await shown(bg)).toBe('blurred 24');
    expect(await (await store.blurred())!.blob.text()).toBe('blurred 24');
    await fail();
    expect(await shown(bg)).toBe('photo');
    await fail(); // the photo can't be drawn either: nothing more to try
    expect(blur).toHaveBeenCalledTimes(1);
    expect(await (await store.get())!.text()).toBe('photo');
  });

  it('Remove tapped while a photo is being added removes it', async () => {
    stubImages(); namedUrls();
    let ready!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (ready = r)));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    const adding = bg.addPhoto(new Blob(['new']));
    await vi.waitFor(() => expect(blur).toHaveBeenCalled());
    const removing = bg.removePhoto();
    ready(new Blob(['copy'])); await Promise.all([adding, removing]);
    expect(await store.get()).toBeNull(); expect(await store.blurred()).toBeNull();
    expect(bg.photoUrl()).toBeNull(); expect(bg.backdropUrl()).toBeNull();
    expect(loadBg().photo).toBe(false);
  });

  it('two photos added at once: the last one is shown and stored, also when it fails to save', async () => {
    stubImages(); const { shown, made } = namedUrls();
    let n = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb: BlobCallback) => cb(new Blob([`photo ${++n}`])));
    blur.mockImplementation(async (b) => { const t = await b.text(); if (t === 'photo 1') await new Promise((r) => setTimeout(r, 20)); return new Blob([`${t} copy`]); });
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    await Promise.all([bg.addPhoto(new Blob(['a'])), bg.addPhoto(new Blob(['b']))]);
    const agree = async (name: string) => {
      expect(await shown(bg)).toBe(`${name} copy`);
      expect(await made[Number(bg.photoUrl()!.slice(5))].text()).toBe(name);
      expect(await (await store.get())!.text()).toBe(name);
      expect(await (await store.blurred())!.blob.text()).toBe(`${name} copy`);
    };
    await agree('photo 2');
    const put = store.put; let puts = 0;
    vi.spyOn(store, 'put').mockImplementation(async (b) => { if (++puts === 2) throw new Error('full'); return put(b); });
    const both = await Promise.allSettled([bg.addPhoto(new Blob(['c'])), bg.addPhoto(new Blob(['d']))]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    await agree('photo 3');
  });

  it('a theme tapped while a photo is being added stays; the photo is kept for later', async () => {
    stubImages(); namedUrls();
    let ready!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (ready = r)));
    const bg = TestBed.inject(Backgrounds);
    await bg.init();
    const adding = bg.addPhoto(new Blob(['new']));
    await vi.waitFor(() => expect(blur).toHaveBeenCalled());
    bg.pickTheme('violet');
    ready(new Blob(['copy'])); await adding;
    expect(html.dataset['theme']).toBe('violet');
    expect(loadBg().photo).toBe(false);
    expect(await store.get()).not.toBeNull();
    bg.usePhoto();
    expect(html.dataset['theme']).toBe('photo');
  });
});
