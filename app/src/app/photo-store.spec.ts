import { idbPhotoStore } from './photo-store';

// A tiny IndexedDB stand-in (jsdom has none). `fail` decides how a write ends.
type Fail = 'none' | 'abort' | 'error';
function fakeIdb(opts: { fail?: Fail; open?: 'ok' | 'error' | 'blocked' } = {}) {
  const data = new Map<string, unknown>();
  let opens = 0;
  const later = (f: () => void) => setTimeout(f, 0);
  const db = {
    createObjectStore: () => {},
    transaction: (_s: string, mode: IDBTransactionMode) => {
      const tx: any = { oncomplete: null, onerror: null, onabort: null, error: null };
      const request = (result: () => unknown, write: boolean) => {
        const r: any = { onsuccess: null, onerror: null, result: undefined, error: null };
        later(() => {
          r.result = result(); r.onsuccess?.();
          later(() => {
            const fail = write ? opts.fail ?? 'none' : 'none';
            if (fail === 'abort') { tx.error = new DOMException('full', 'QuotaExceededError'); tx.onabort?.(); }
            else if (fail === 'error') { tx.error = new DOMException('bad', 'UnknownError'); tx.onerror?.(); }
            else tx.oncomplete?.();
          });
        });
        return r;
      };
      tx.objectStore = () => ({
        get: (k: string) => request(() => data.get(k), false),
        put: (v: unknown, k: string) => request(() => { if (mode === 'readwrite' && opts.fail === 'none') data.set(k, v); return k; }, true),
        delete: (k: string) => request(() => { data.delete(k); }, true),
      });
      return tx;
    },
  };
  const factory = {
    get opens() { return opens; },
    open: () => {
      opens++;
      const r: any = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null, result: db, error: null };
      const how = opens === 1 ? opts.open ?? 'ok' : 'ok';
      later(() => {
        if (how === 'error') { r.error = new Error('nope'); r.onerror?.(); }
        else if (how === 'blocked') r.onblocked?.();
        else { r.onupgradeneeded?.(); r.onsuccess?.(); }
      });
      return r;
    },
  };
  return { factory: factory as unknown as IDBFactory & { opens: number }, data };
}

describe('idbPhotoStore', () => {
  it('stores, returns and clears the photo', async () => {
    const { factory } = fakeIdb({ fail: 'none' });
    const s = idbPhotoStore(factory);
    const b = new Blob(['p']);
    await s.put(b);
    expect(await s.get()).toBe(b);
    await s.clear();
    expect(await s.get()).toBeNull();
  });

  it('put fails when the write is aborted after the request succeeded (disk full)', async () => {
    const s = idbPhotoStore(fakeIdb({ fail: 'abort' }).factory);
    await expect(s.put(new Blob(['p']))).rejects.toBeTruthy();
  });

  it('put fails when the transaction errors', async () => {
    const s = idbPhotoStore(fakeIdb({ fail: 'error' }).factory);
    await expect(s.put(new Blob(['p']))).rejects.toBeTruthy();
  });

  it('a failed or blocked open is retried next time instead of being kept', async () => {
    for (const open of ['error', 'blocked'] as const) {
      const { factory } = fakeIdb({ fail: 'none', open });
      const s = idbPhotoStore(factory);
      await expect(s.get()).rejects.toBeTruthy();
      expect(await s.get()).toBeNull();
      expect(factory.opens).toBe(2);
    }
  });

  it('rejects when the device has no IndexedDB', async () => {
    await expect(idbPhotoStore(undefined).get()).rejects.toBeTruthy();
  });
});
