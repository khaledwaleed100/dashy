/** The photo as it is drawn: blurred by `px`, darkened by `darken` percent and shaded for text (blur-photo.ts). Only a cache. */
export type BlurredPhoto = { blob: Blob; px: number; darken: number };

/** Where the custom background photo and its blurred copy live. IndexedDB on the phone; memory in tests. */
export interface PhotoStore {
  get(): Promise<Blob | null>;
  /** Saves a photo and drops the copy of the one before it. */
  put(b: Blob): Promise<void>;
  blurred(): Promise<BlurredPhoto | null>;
  putBlurred(c: BlurredPhoto): Promise<void>;
  /** Removes the photo and its copy. */
  clear(): Promise<void>;
}

export function memoryPhotoStore(): PhotoStore {
  let photo: Blob | null = null, copy: BlurredPhoto | null = null;
  return {
    get: async () => photo,
    put: async (b) => { photo = b; copy = null; },
    blurred: async () => copy,
    putBlurred: async (c) => { copy = c; },
    clear: async () => { photo = copy = null; },
  };
}

const DB = 'dashy', STORE = 'bg', ID = 'photo', BLURRED = 'photo-blurred';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

/** A write counts only once its transaction has committed: a full disk shows up as an abort after the request succeeded. */
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error('write failed'));
    tx.onabort = () => rej(tx.error ?? new Error('write aborted'));
  });
}

// What's stored may be from another version or damaged.
const asPhoto = (v: unknown) => (v instanceof Blob ? v : null);
function asBlurred(v: unknown): BlurredPhoto | null {
  const c = v as Partial<BlurredPhoto> | null | undefined;
  return c && c.blob instanceof Blob && c.blob.size > 0 && Number.isFinite(c.px) && Number.isFinite(c.darken) ? { blob: c.blob, px: c.px!, darken: c.darken! } : null;
}

/** Database `dashy`, store `bg`, keys `photo` (a Blob, as since the first version) and `photo-blurred`. */
export function idbPhotoStore(factory: IDBFactory | undefined = globalThis.indexedDB): PhotoStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => db ??= new Promise<IDBDatabase>((res, rej) => {
    if (!factory) { rej(new Error('No storage for photos on this device.')); return; }
    const r = factory.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Photo storage is busy.'));
  }).catch((e) => { db = null; throw e; }); // try again next time instead of keeping the failure
  const write = async (f: (s: IDBObjectStore) => void) => {
    const tx = (await open()).transaction(STORE, 'readwrite');
    const done = committed(tx);
    f(tx.objectStore(STORE));
    await done;
  };
  const read = async (key: string): Promise<unknown> => req((await open()).transaction(STORE, 'readonly').objectStore(STORE).get(key));
  return {
    get: async () => asPhoto(await read(ID)),
    put: (b) => write((s) => { s.put(b, ID); s.delete(BLURRED); }),
    blurred: async () => asBlurred(await read(BLURRED)),
    putBlurred: (c) => write((s) => { s.put(c, BLURRED); }),
    clear: () => write((s) => { s.delete(ID); s.delete(BLURRED); }),
  };
}
