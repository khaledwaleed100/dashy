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

/** A write counts only once its transaction has committed: a full disk shows up as an abort after the request succeeded. */
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error('write failed'));
    tx.onabort = () => rej(tx.error ?? new Error('write aborted'));
  });
}

/** Database `dashy`, store `bg`, key `photo`. */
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
  const write = async (f: (s: IDBObjectStore) => IDBRequest) => {
    const tx = (await open()).transaction(STORE, 'readwrite');
    const done = committed(tx);
    f(tx.objectStore(STORE));
    await done;
  };
  return {
    get: async () => ((await req((await open()).transaction(STORE, 'readonly').objectStore(STORE).get(ID))) as Blob | undefined) ?? null,
    put: (b) => write((s) => s.put(b, ID)),
    clear: () => write((s) => s.delete(ID)),
  };
}
