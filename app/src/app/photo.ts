import { fitWithin } from './cliputil';

export const UNREADABLE = "Couldn't read that picture. Try a JPEG or PNG.";

async function decode(file: Blob): Promise<ImageBitmap> {
  try { return await createImageBitmap(file); } catch { throw new Error(UNREADABLE); }
}

function canvasFor(bmp: ImageBitmap, max: number): HTMLCanvasElement {
  const { w, h } = fitWithin(bmp.width, bmp.height, max);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error(UNREADABLE);
  g.fillStyle = '#000000'; // a PNG's transparent areas become black, not the JPEG default
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  return c;
}

/** A JPEG (quality 0.85) whose long side is at most `max`; never enlarged. */
export async function resizePhoto(file: Blob, max = 1600): Promise<Blob> {
  const bmp = await decode(file);
  try {
    if (!bmp.width || !bmp.height) throw new Error(UNREADABLE);
    const c = canvasFor(bmp, max);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(UNREADABLE))), 'image/jpeg', 0.85));
  } finally {
    bmp.close?.();
  }
}

/** The photo's pixels at thumbnail size (RGBA), for picking accent colours. */
export async function photoPixels(file: Blob, size = 64): Promise<Uint8ClampedArray> {
  const bmp = await decode(file);
  try {
    const c = canvasFor(bmp, size);
    return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  } finally {
    bmp.close?.();
  }
}
