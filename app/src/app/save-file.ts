import { InjectionToken } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import type { Directory, FilesystemPlugin } from '@capacitor/filesystem';
import type { SharePlugin } from '@capacitor/share';
import { toBase64 } from './bytes';

// The one way the app keeps a file on the phone (Files, Screen and Clipboard).
// Android's WebView has neither Web Share nor downloads, so in the app the bytes are written by the Filesystem
// plugin into Documents/Rabtix; if the phone refuses that, into the cache and from there to the share sheet.

/** Bytes per write: a multiple of 3, so every piece is whole base64. */
export const PIECE = 786_432;
const FOLDER = 'Rabtix';
const DOCUMENTS = 'Documents/Rabtix';
const SHARED = 'the app you chose';
const MAX_NAME = 255; // Android's limit, in bytes
const KEEP_CACHED_MS = 600_000; // the app that was given a file may still be reading it
const MISSING = 'OS-PLUG-FILE-0008';
const PART = /^dashy-[0-9a-f]{16}\.part$/;

/** `where` names the place for the UI ('' in a browser, which does not tell). Rejects with an AbortError when the user closed the share sheet or `signal` fired. */
export type SaveFile = (blob: Blob, name: string, signal?: AbortSignal) => Promise<{ where: string }>;
type Fs = Pick<FilesystemPlugin, 'checkPermissions' | 'requestPermissions' | 'writeFile' | 'appendFile' | 'stat' | 'rename' | 'deleteFile' | 'readdir' | 'getUri'>;
export type SaveDeps = {
  native(): boolean;
  plugins(): Promise<{ fs: Fs; share: Pick<SharePlugin, 'share'> }>; // wrapped in an object: a plugin itself looks like a promise to `await`
  web(blob: Blob, name: string): Promise<void>;
  now(): number;
  id(): string; // 16 hex characters
};

export const savedText = (where: string): string => (where === SHARED ? `Sent to ${where}` : where ? `Saved in ${where}` : 'Saved');

const abort = (why: string) => Object.assign(new Error(why), { name: 'AbortError' });
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** A file name from the laptop, made safe for the phone: one path part, no control or direction-override characters, never hidden or empty. */
export function safeName(name: string): string {
  const s = (name.split(/[\\/]/).pop() ?? '').replace(/[\p{Cc}\p{Cs}:*?"<>|\u202a-\u202e\u2066-\u2069]/gu, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  return s || 'file';
}

/** `name`, or `name (n).ext` from the second on, cut (whole characters, ending kept) to what Android allows. */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && bytes(name.slice(dot)) <= 32;
  const tail = `${n > 1 ? ` (${n})` : ''}${hasExt ? name.slice(dot) : ''}`;
  const room = MAX_NAME - bytes(tail);
  let stem = '', used = 0;
  for (const ch of hasExt ? name.slice(0, dot) : name) {
    used += bytes(ch);
    if (used > room) break;
    stem += ch;
  }
  return stem + tail;
}

export function createSaver(d: SaveDeps): SaveFile {
  const live = new Set<string>(); // files a save is using now: never cleaned up
  let asking: Promise<boolean> | null = null;
  let last: Promise<unknown> = Promise.resolve();

  // Two saves at once share one question (Android refuses a second one while the first is on screen).
  // Android 11 and newer answer "granted" without asking.
  const allowed = (fs: Fs): Promise<boolean> => asking ??= (async () => {
    const has = await fs.checkPermissions();
    return (has.publicStorage === 'granted' ? has : await fs.requestPermissions()).publicStorage === 'granted';
  })().finally(() => { asking = null; });

  // Best effort: temporary files of a save that was killed, and cache files handed out a while ago.
  async function tidy(fs: Fs, directory: Directory, cache: boolean): Promise<void> {
    try {
      for (const f of (await fs.readdir({ path: FOLDER, directory })).files) {
        const path = `${FOLDER}/${f.name}`;
        if (live.has(directory + path) || !(PART.test(f.name) || (cache && f.mtime < d.now() - KEEP_CACHED_MS))) continue;
        await fs.deleteFile({ path, directory }).catch(() => undefined);
      }
    } catch { /* no folder yet */ }
  }

  // The plugin's rename silently replaces its target, so: one save at a time looks for a free name and takes it.
  function settle(fs: Fs, directory: Directory, from: string, name: string, size: number, check: () => void): Promise<string> {
    const take = async () => {
      for (let n = 1; n < 1000; n++) {
        const to = `${FOLDER}/${numbered(name, n)}`;
        const free = await fs.stat({ path: to, directory }).then(() => false, (e) => (e as { code?: string })?.code === MISSING); // cannot tell: taken
        if (!free) continue;
        check(); // cancelled meanwhile: it must not appear in the folder
        try { await fs.rename({ from, to, directory, toDirectory: directory }); }
        catch (e) {
          // a refused rename becomes copy + delete inside the plugin, and may stop at any point of that
          const there = await fs.stat({ path: to, directory }).catch(() => null);
          if (there?.size !== size) {
            if (there) await fs.deleteFile({ path: to, directory }).catch(() => undefined);
            throw e;
          }
          await fs.deleteFile({ path: from, directory }).catch(() => undefined);
        }
        return to;
      }
      throw new Error('No free name');
    };
    const mine = last.then(take);
    last = mine.catch(() => undefined);
    return mine;
  }

  /** Writes the whole file and only then gives it its name. Returns its path. */
  async function write(fs: Fs, directory: Directory, blob: Blob, name: string, signal?: AbortSignal): Promise<string> {
    const path = `${FOLDER}/dashy-${d.id()}.part`;
    const check = () => { if (signal?.aborted) throw abort('Stopped'); };
    live.add(directory + path);
    try {
      let at = 0;
      do {
        check();
        const data = toBase64(new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer()));
        if (at === 0) await fs.writeFile({ path, directory, data, recursive: true });
        else await fs.appendFile({ path, directory, data });
        at += PIECE;
      } while (at < blob.size);
      check();
      if ((await fs.stat({ path, directory })).size !== blob.size) throw new Error('Not every byte was written');
      return await settle(fs, directory, path, name, blob.size, check);
    } catch (e) {
      await fs.deleteFile({ path, directory }).catch(() => undefined);
      throw e;
    } finally { live.delete(directory + path); }
  }

  async function handOver(fs: Fs, share: Pick<SharePlugin, 'share'>, path: string, directory: Directory): Promise<void> {
    live.add(directory + path);
    try {
      const { uri } = await fs.getUri({ path, directory });
      const r = await share.share({ files: [uri], dialogTitle: 'Save or send' });
      if (!r.activityType) throw abort('Share canceled'); // the sheet went away and no app was chosen
    } catch (e) {
      // the cached file stays for now: some phones say "canceled" although an app is reading it
      if ((e as Error)?.name === 'AbortError' || /cancell?ed/i.test((e as Error)?.message ?? '')) throw abort('Share canceled');
      await fs.deleteFile({ path, directory }).catch(() => undefined);
      throw e;
    } finally { live.delete(directory + path); }
  }

  return async (blob, name, signal) => {
    if (!d.native()) { await d.web(blob, name); return { where: '' }; }
    const { fs, share } = await d.plugins();
    const documents = 'DOCUMENTS' as Directory, cache = 'CACHE' as Directory; // the enum itself would pull the plugin into the start-up bundle
    const safe = safeName(name);
    await tidy(fs, cache, true);
    try {
      if (!(await allowed(fs))) throw new Error('Permission refused');
      await tidy(fs, documents, false);
      const path = await write(fs, documents, blob, safe, signal);
      // The plugin tells Android's media index about a file it writes, not one it renames: adding nothing makes a picture show in the gallery.
      await fs.appendFile({ path, directory: documents, data: '' }).catch(() => undefined);
      return { where: DOCUMENTS };
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
    }
    await handOver(fs, share, await write(fs, cache, blob, safe, signal), cache);
    return { where: SHARED };
  };
}

/** In a browser: the share sheet when it can take the file, else a normal download. */
async function saveInBrowser(blob: Blob, name: string): Promise<void> {
  try {
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e; // the user closed the share sheet: the caller keeps the file ready
    // anything else: fall through to the plain download
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const saveToPhone: SaveFile = createSaver({
  native: () => Capacitor.isNativePlatform(),
  plugins: async () => {
    const [f, s] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    return { fs: f.Filesystem, share: s.Share };
  },
  web: saveInBrowser,
  now: () => Date.now(),
  id: () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join(''),
});

export const SAVE_FILE = new InjectionToken<SaveFile>('SAVE_FILE', { providedIn: 'root', factory: () => saveToPhone });
