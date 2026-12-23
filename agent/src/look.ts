// The window's look: a theme, light or dark, and the user's own photo behind it (agent/window-photo.jpg).
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';

const THEMES = ['mint', 'sand', 'violet', 'ice'] as const, MODES = ['system', 'light', 'dark'] as const;
export type Look = { theme: (typeof THEMES)[number]; mode: (typeof MODES)[number]; photo: number | null }; // photo: its version number
export const PHOTO_MAX = 8 * 1024 * 1024;
export const PHOTO_BIG = 'That photo is too big. Pick a smaller one.';

/** Whatever was saved or asked for, as a Look; unknown values keep those of `base`. */
export function readLook(v: unknown, base: Look = { theme: 'mint', mode: 'system', photo: null }): Look {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    theme: THEMES.find((t) => t === o.theme) ?? base.theme,
    mode: MODES.find((m) => m === o.mode) ?? base.mode,
    photo: typeof o.photo === 'number' && Number.isSafeInteger(o.photo) && o.photo > 0 ? o.photo : base.photo,
  };
}

export function createPhoto(agentDir: string) {
  const file = join(agentDir, 'window-photo.jpg');
  return {
    has: (): boolean => existsSync(file),
    read: (): Promise<Buffer | null> => fs.readFile(file).catch(() => null),
    async put(bytes: Buffer): Promise<void> {
      if (bytes.length > PHOTO_MAX) throw new Error(PHOTO_BIG);
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error("That photo couldn't be used. Try another one.");
      await fs.writeFile(`${file}.tmp`, bytes);
      await fs.rename(`${file}.tmp`, file);
    },
    remove: (): Promise<void> => fs.rm(file, { force: true }),
  };
}
export type Photo = ReturnType<typeof createPhoto>;
