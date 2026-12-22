import { InjectionToken } from '@angular/core';
import { shadeForText } from './accent';
import { fitWithin } from './cliputil';

const FAILED = "Couldn't blur that picture.";

type Picture = { source: CanvasImageSource; width: number; height: number; done(): void };

/** An <img> also reads what createImageBitmap can't (an SVG cover). */
async function decode(blob: Blob): Promise<Picture> {
  try {
    const b = await createImageBitmap(blob);
    return { source: b, width: b.width, height: b.height, done: () => b.close?.() };
  } catch { /* try the other way */ }
  const url = URL.createObjectURL(blob);
  const done = () => URL.revokeObjectURL(url);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res({ source: img, width: img.naturalWidth, height: img.naturalHeight, done });
    img.onerror = () => { done(); rej(new Error(FAILED)); };
    img.src = url;
  });
}

function draw(from: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error(FAILED);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.fillStyle = '#000000'; g.fillRect(0, 0, w, h); // transparent areas become black, as in photo.ts
  g.drawImage(from, 0, 0, w, h);
  return c;
}

/**
 * A blurred copy (JPEG) of a picture that covers the screen: drawn small and scaled back up in steps, so it costs a few
 * milliseconds once instead of a live blur on every frame. `px` means what it means in CSS; never above the screen's size.
 * With `darken` (0 to 100) the copy is also darkened and shaded so that light text can be read anywhere on it (accent.ts).
 */
export async function blurPhoto(blob: Blob, px: number, darken?: number): Promise<Blob> {
  const pic = await decode(blob);
  try {
    if (!pic.width || !pic.height) throw new Error(FAILED);
    const sw = Math.min(screen.width, screen.height) || 360, sh = Math.max(screen.width, screen.height) || 780;
    const full = fitWithin(pic.width, pic.height, px > 0 ? sh : sh * (window.devicePixelRatio || 1)); // unblurred: every pixel the screen has
    const cover = Math.max(sw / full.w, sh / full.h); // how much the copy is enlarged to fill the screen
    // Each halving and doubling back spreads a dot by about half the small picture's pixel size.
    const steps = [full], most = Math.max(1, (px / cover) * 1.8);
    for (let k = 2; k <= most; k *= 2) steps.push({ w: Math.max(1, Math.round(full.w / k)), h: Math.max(1, Math.round(full.h / k)) });
    const rest = most / 2 ** (steps.length - 1); // what's left between two halvings, so every slider position differs
    if (rest > 1.05) steps.push({ w: Math.max(1, Math.round(full.w / most)), h: Math.max(1, Math.round(full.h / most)) });
    let c = draw(pic.source, full.w, full.h);
    for (const s of steps.slice(1)) c = draw(c, s.w, s.h);
    for (const s of steps.slice(0, -1).reverse()) c = draw(c, s.w, s.h);
    if (darken !== undefined) {
      const g = c.getContext('2d')!, d = g.getImageData(0, 0, c.width, c.height);
      shadeForText(d.data, darken);
      g.putImageData(d, 0, 0);
    }
    // sharp edges: a stronger JPEG squeeze would add light specks beside them
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(FAILED))), 'image/jpeg', px > 0 ? 0.9 : 0.97));
  } finally { pic.done(); }
}

export const BLUR_PHOTO = new InjectionToken<typeof blurPhoto>('blur-photo', { providedIn: 'root', factory: () => blurPhoto });
