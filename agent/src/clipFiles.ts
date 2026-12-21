import * as nodeFs from 'node:fs/promises';
import type { ClipFiles } from './clipboard.ts';

// Picture files in a real folder (%TEMP%\dashy-clips on Windows).
export function nodeClipFiles(dir: string, fs: typeof nodeFs = nodeFs): ClipFiles {
  return {
    read: (path) => fs.readFile(path),
    size: async (path) => (await fs.stat(path)).size,
    remove: (path) => fs.rm(path, { force: true }), // a missing file is fine
    clearAll: async () => {
      await fs.rm(dir, { recursive: true, force: true });
      await fs.mkdir(dir, { recursive: true });
    },
  };
}
