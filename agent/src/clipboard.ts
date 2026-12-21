import type { ClipContent, ClipItem, ServerMsg } from './protocol.ts';

// What the laptop's clipboard holds. A picture is never passed as bytes: the helper saves it as a
// full file plus a small JPEG preview and hands back their paths.
export type RawClip = { kind: 'text'; text: string } | { kind: 'image'; file: string; preview: string };
export type ClipSource = {
  seq(): Promise<number>; // changes whenever anything is copied; cheap to poll
  read(): Promise<RawClip | null>;
  writeText(text: string): Promise<void>;
  writeImage(file: string): Promise<void>; // puts the full picture file on the laptop clipboard
  importImage(dataUrl: string): Promise<{ file: string; preview: string }>; // a phone picture → full file + preview
  jpegOf(file: string): Promise<string>; // full-resolution JPEG copy of a picture file; returns its path
};
// Where picture files live (the temp folder on Windows, memory elsewhere).
export type ClipFiles = { read(path: string): Promise<Buffer>; size(path: string): Promise<number>; remove(path: string): Promise<void>; clearAll(): Promise<void> };

const unavailable = async (): Promise<never> => { throw new Error('The clipboard is not available on this laptop.'); };
export const noClipboard: ClipSource = { seq: async () => 0, read: async () => null, writeText: unavailable, writeImage: unavailable, importImage: unavailable, jpegOf: unavailable };

const dataUrlBytes = (u: string) => Buffer.from(u.slice(u.indexOf(',') + 1), 'base64');
const extOf = (dataUrl: string) => (/^data:image\/(png|jpeg|webp)/.exec(dataUrl)?.[1] ?? 'png').replace('jpeg', 'jpg');
const mimeOf = (path: string) => (/\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg');

// In-memory file store: paths are made-up names, contents are kept as bytes. removed lists every deleted path.
export function memoryClipFiles() {
  const store = new Map<string, Buffer>();
  const removed: string[] = [];
  let n = 0;
  const missing = (p: string) => new Error(`No such clipboard file: ${p}`);
  const files: ClipFiles = {
    read: async (p) => { const b = store.get(p); if (!b) throw missing(p); return b; },
    size: async (p) => { const b = store.get(p); if (!b) throw missing(p); return b.length; },
    remove: async (p) => { if (store.delete(p)) removed.push(p); },
    clearAll: async () => { for (const p of store.keys()) removed.push(p); store.clear(); },
  };
  const put = (bytes: Buffer, ext: string) => { const p = `mem-clip-${++n}.${ext}`; store.set(p, bytes); return p; };
  return { files, removed, put };
}

// In-memory stand-in for development and non-Windows machines. copy() plays the part of Ctrl+C on the laptop.
// Like the real helper, every read of a picture makes a fresh full file and preview (the preview is the same bytes).
export function createFakeClipboard() {
  const mem = memoryClipFiles();
  let seq = 1, cur: ClipContent | null = null;
  const save = (dataUrl: string) => {
    const bytes = dataUrlBytes(dataUrl), ext = extOf(dataUrl);
    return { file: mem.put(bytes, ext), preview: mem.put(bytes, ext) };
  };
  const source: ClipSource = {
    seq: async () => seq,
    read: async () => (cur === null ? null : cur.kind === 'text' ? cur : { kind: 'image', ...save(cur.image) }),
    writeText: async (text) => { cur = { kind: 'text', text }; seq++; },
    writeImage: async (file) => { cur = { kind: 'image', image: `data:${mimeOf(file)};base64,${(await mem.files.read(file)).toString('base64')}` }; seq++; },
    importImage: async (dataUrl) => save(dataUrl),
    jpegOf: async (file) => mem.put(await mem.files.read(file), 'jpg'),
  };
  return {
    source,
    files: mem.files,
    copy(c: ClipContent) { cur = c; seq++; },
    removed: mem.removed,
  };
}

const MAX_ITEMS = 20, MAX_BYTES = 40_000_000;
const MAX_DATA_URL = 16_000_000; // the message limit: a full picture's data URL must fit, as PNG or else as JPEG
const dataUrlLength = (mime: string, bytes: number) => `data:${mime};base64,`.length + 4 * Math.ceil(bytes / 3);
const GIVE_UP_AFTER = 3;

type Files = { file: string; preview: string };
type Entry = { item: ClipItem; size: number; files?: Files };

export function createClipboardHub(o: { source: ClipSource; files: ClipFiles; emit: (m: ServerMsg) => void; now?: () => number; log?: (msg: string) => void; readTimeoutMs?: number }) {
  const { source, files, emit, now = Date.now, log = (m: string) => console.warn(m), readTimeoutMs = 10_000 } = o;
  let entries: Entry[] = []; // newest first
  let nextId = 1;
  let lastSeq: number | null = null;
  let reading = false; // a read is in flight: later polls return at once instead of piling up behind it
  let failSeq: number | null = null, fails = 0;

  const dropFiles = (f?: Files) => { if (f) for (const p of [f.file, f.preview]) files.remove(p).catch(() => {}); };
  const asDataUrl = async (path: string) => `data:${mimeOf(path)};base64,${(await files.read(path)).toString('base64')}`;

  // A picture's files → what the list holds: the preview as a data URL for phones, the full file's size for the history limit.
  const describe = async (f: Files) => ({ image: await asDataUrl(f.preview), size: await files.size(f.file) });

  const isNewest = (c: { kind: 'text'; text: string } | { kind: 'image'; image: string }) => {
    const top = entries[0]?.item;
    return !!top && top.kind === c.kind && (c.kind === 'text' ? (top as { text: string }).text === c.text : (top as { image: string }).image === c.image);
  };

  // Adds unless it's the same as the newest item; a duplicate's fresh files are deleted.
  const add = (c: { kind: 'text'; text: string } | { kind: 'image'; image: string }, size: number, from: ClipItem['from'], f?: Files) => {
    if (isNewest(c)) { if (f && f.file !== entries[0].files?.file) dropFiles(f); return; }
    const item = { ...c, id: nextId++, at: now(), from } as ClipItem;
    entries.unshift({ item, size, files: f });
    emit({ type: 'clipAdd', item });
    let bytes = 0;
    entries = entries.filter((e, i) => {
      bytes += e.size;
      const keep = i < MAX_ITEMS && (bytes <= MAX_BYTES || i === 0);
      if (!keep) { emit({ type: 'clipDel', id: e.item.id }); dropFiles(e.files); }
      return keep;
    });
  };

  const addRaw = async (c: RawClip, from: ClipItem['from']) => {
    if (c.kind === 'text') return add({ kind: 'text', text: c.text }, c.text.length, from);
    const f = { file: c.file, preview: c.preview };
    try {
      const d = await describe(f);
      add({ kind: 'image', image: d.image }, d.size, from, f);
    } catch (e) { dropFiles(f); throw e; }
  };

  const find = (id: number) => {
    const e = entries.find((x) => x.item.id === id);
    if (!e) throw new Error('That clipboard item is gone.');
    return e;
  };

  // A read that hasn't settled in time counts as a failed try; if it settles later, its files are thrown away.
  const readWithTimeout = () => {
    const r = source.read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, rej) => { timer = setTimeout(() => {
      r.then((c) => { if (c?.kind === 'image') dropFiles(c); }, () => {});
      rej(new Error('The clipboard took too long to read.'));
    }, readTimeoutMs); });
    return Promise.race([r, late]).finally(() => clearTimeout(timer));
  };

  const pollOnce = async () => {
    const s = await source.seq();
    if (lastSeq === null) { lastSeq = s; return; }
    if (s === lastSeq) return;
    const before = lastSeq;
    try {
      const c = await readWithTimeout();
      if (lastSeq !== before) { if (c?.kind === 'image') dropFiles(c); return; } // a phone write landed meanwhile: this copy is stale
      if (c) await addRaw(c, 'laptop');
      if (lastSeq === before) lastSeq = s; // a phone send/use that finished meanwhile already moved it on; never go backwards
      failSeq = null; fails = 0;
    } catch (e) {
      // lastSeq stays, so the next poll retries, but only a few times: a picture the helper can't read must not be retried forever
      fails = failSeq === s ? fails + 1 : 1;
      failSeq = s;
      if (fails >= GIVE_UP_AFTER) { if (lastSeq === before) lastSeq = s; failSeq = null; fails = 0; log(`clipboard picture skipped after ${GIVE_UP_AFTER} failures`); }
      throw e;
    }
  };

  return {
    // Called about once a second. The first call only notes the current state, so whatever was
    // already on the clipboard (maybe a password) is never imported. While a read is still in flight,
    // poll returns at once: a slow helper never makes polls pile up.
    async poll(): Promise<void> {
      if (reading) return;
      reading = true;
      try { await pollOnce(); } finally { reading = false; }
    },
    async send(c: ClipContent): Promise<void> {
      if (c.kind === 'text') {
        await source.writeText(c.text);
        lastSeq = await source.seq(); // our own write must not come back as a laptop copy
        return add(c, c.text.length, 'phone');
      }
      const f = await source.importImage(c.image);
      try {
        const d = await describe(f);
        await source.writeImage(f.file);
        lastSeq = await source.seq();
        add({ kind: 'image', image: d.image }, d.size, 'phone', f);
      } catch (e) { dropFiles(f); throw e; }
    },
    async use(id: number): Promise<void> {
      const e = find(id);
      try {
        if (e.item.kind === 'text') await source.writeText(e.item.text);
        else await source.writeImage(e.files!.file); // the full picture, never the preview
        lastSeq = await source.seq();
      } catch { throw new Error('That clipboard item is gone.'); } // the helper's own text (.NET errors, temp paths) never reaches the phone
    },
    // The full picture as a data URL: PNG when its data URL fits in one message, else a full-resolution JPEG.
    async get(id: number): Promise<{ image: string }> {
      const e = find(id);
      if (!e.files) throw new Error("That item isn't a picture.");
      const { file } = e.files;
      const gone = () => new Error('That clipboard item is gone.'); // never let a file path reach the phone
      let size: number;
      try { size = await files.size(file); } catch { throw gone(); }
      if (dataUrlLength(mimeOf(file), size) <= MAX_DATA_URL) {
        try { return { image: await asDataUrl(file) }; } catch { throw gone(); }
      }
      let jpeg: string | undefined;
      try {
        jpeg = await source.jpegOf(file);
        if (dataUrlLength('image/jpeg', await files.size(jpeg)) > MAX_DATA_URL) throw new Error('That picture is too big to send.');
        return { image: `data:image/jpeg;base64,${(await files.read(jpeg)).toString('base64')}` };
      } catch (err) {
        throw (err as Error).message === 'That picture is too big to send.' ? err : gone();
      } finally { if (jpeg) files.remove(jpeg).catch(() => {}); }
    },
    remove(id: number): void {
      const e = entries.find((x) => x.item.id === id);
      if (e) { entries = entries.filter((x) => x !== e); emit({ type: 'clipDel', id }); dropFiles(e.files); }
    },
    snapshot: (): Extract<ServerMsg, { type: 'clipList' }> => ({ type: 'clipList', items: entries.map((e) => e.item) }),
  };
}
export type ClipboardHub = ReturnType<typeof createClipboardHub>;
