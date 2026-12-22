import { blurPhoto } from './blur-photo';

describe('blurPhoto', () => {
  let drawn: { w: number; h: number }[];
  let out: { w: number; h: number; type?: string } | null;
  let closed: number;
  beforeEach(() => {
    drawn = []; out = null; closed = 0;
    vi.stubGlobal('screen', { width: 360, height: 780 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return { fillStyle: '', imageSmoothingEnabled: true, imageSmoothingQuality: 'low', fillRect: () => {}, drawImage: () => { drawn.push({ w: this.width, h: this.height }); } } as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string) {
      out = { w: this.width, h: this.height, type };
      cb(new Blob(['j'], { type }));
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const bitmap = (width: number, height: number) => vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close: () => { closed++; } })));
  const smallest = () => Math.min(...drawn.map((d) => d.w));

  it('draws the photo small, then back up to the size of the screen', async () => {
    bitmap(1200, 1600);
    const b = await blurPhoto(new Blob(['x']), 24);
    expect(b.type).toBe('image/jpeg');
    expect(out).toMatchObject({ w: 585, h: 780 });
    expect(smallest()).toBeLessThan(30);
    expect(closed).toBe(1);
  });

  it('never makes a picture bigger than the screen or than the photo', async () => {
    bitmap(4000, 3000);
    await blurPhoto(new Blob(['x']), 8);
    expect(drawn.every((d) => Math.max(d.w, d.h) <= 780)).toBe(true);
    bitmap(200, 100); drawn = [];
    await blurPhoto(new Blob(['x']), 8);
    expect(out).toMatchObject({ w: 200, h: 100 });
  });

  it('more blur means a smaller step in between, and never an empty one', async () => {
    bitmap(1200, 1600);
    await blurPhoto(new Blob(['x']), 8);
    const little = smallest(); drawn = [];
    await blurPhoto(new Blob(['x']), 40);
    expect(smallest()).toBeLessThan(little);
    bitmap(3, 2000); drawn = [];
    await blurPhoto(new Blob(['x']), 40);
    expect(drawn.every((d) => d.w >= 1 && d.h >= 1)).toBe(true);
  });

  it('fails for a picture that cannot be read', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('bad'); }));
    vi.stubGlobal('Image', class { onerror?: () => void; set src(_: string) { setTimeout(() => this.onerror?.(), 0); } });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    await expect(blurPhoto(new Blob(['x']), 24)).rejects.toBeTruthy();
  });
});
