/** Where the custom background photo lives. IndexedDB on the phone; memory in tests. */
export interface PhotoStore {
  get(): Promise<Blob | null>;
  put(b: Blob): Promise<void>;
  clear(): Promise<void>;
}

export function memoryPhotoStore(): PhotoStore {
  let photo: Blob | null = null;
  return {
    get: async () => photo,
    put: async (b) => { photo = b; },
    clear: async () => { photo = null; },
  };
}

const DB = 'dashy', STORE = 'bg', ID = 'photo';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

/** Database `dashy`, store `bg`, key `photo`. */
export function idbPhotoStore(): PhotoStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => db ??= new Promise<IDBDatabase>((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('No storage for photos on this device.')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const store = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);
  return {
    get: async () => ((await req((await store('readonly')).get(ID))) as Blob | undefined) ?? null,
    put: async (b) => { await req((await store('readwrite')).put(b, ID)); },
    clear: async () => { await req((await store('readwrite')).delete(ID)); },
  };
}
