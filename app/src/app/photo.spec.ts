import { memoryPhotoStore } from './photo-store';
import { resizePhoto } from './photo';

type Drawn = { w: number; h: number; type?: string; quality?: unknown; fill?: string; filledFirst: boolean };

describe('resizePhoto', () => {
  let drawn: Drawn;
  beforeEach(() => {
    drawn = { w: 0, h: 0, filledFirst: false };
    let filled = false;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return {
        set fillStyle(v: string) { drawn.fill = v; },
        get fillStyle() { return drawn.fill ?? ''; },
        fillRect: () => { filled = true; },
        drawImage: () => { drawn.filledFirst = filled; },
      } as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: unknown) {
      drawn.w = this.width; drawn.h = this.height; drawn.type = type; drawn.quality = quality;
      cb(new Blob(['jpeg'], { type: type ?? 'image/png' }));
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function bitmap(width: number, height: number) {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close: () => {} })));
  }

  it('shrinks a 4000×3000 photo to 1600×1200 JPEG', async () => {
    bitmap(4000, 3000);
    const out = await resizePhoto(new Blob(['x'], { type: 'image/jpeg' }));
    expect(drawn).toMatchObject({ w: 1600, h: 1200, type: 'image/jpeg', quality: 0.85 });
    expect(out.type).toBe('image/jpeg');
  });

  it('never enlarges a small photo', async () => {
    bitmap(800, 600);
    await resizePhoto(new Blob(['x']));
    expect(drawn).toMatchObject({ w: 800, h: 600 });
  });

  it('fills transparent areas with black before drawing', async () => {
    bitmap(1000, 1000);
    await resizePhoto(new Blob(['x'], { type: 'image/png' }));
    expect(drawn.fill).toBe('#000000');
    expect(drawn.filledFirst).toBe(true);
  });

  it('explains an unreadable picture', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new DOMException('bad', 'InvalidStateError'); }));
    await expect(resizePhoto(new Blob(['heic']))).rejects.toThrow("Couldn't read that picture. Try a JPEG or PNG.");
  });
});

describe('memoryPhotoStore', () => {
  it('keeps, returns and clears one photo', async () => {
    const s = memoryPhotoStore();
    expect(await s.get()).toBeNull();
    const b = new Blob(['p']);
    await s.put(b);
    expect(await s.get()).toBe(b);
    await s.putBlurred({ blob: b, px: 24, darken: 0 });
    await s.put(b);
    expect(await s.blurred()).toBeNull();
    await s.putBlurred({ blob: b, px: 24, darken: 0 });
    await s.clear();
    expect(await s.get()).toBeNull();
    expect(await s.blurred()).toBeNull();
  });
});
