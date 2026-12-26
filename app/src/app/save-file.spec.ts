import { PIECE, createSaver, numbered, safeName, saveToPhone, savedText, type SaveDeps } from './save-file';

const err = (code: string, message = code) => Object.assign(new Error(message), { code });
const MISSING = 'OS-PLUG-FILE-0008';
const bytesOf = (s: string) => new TextEncoder().encode(s).length;
const data = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + (i >> 8)) & 255; return b; };
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Behaves like the Android plugin: rename silently replaces its target, stat and delete reject with a code when nothing is there. */
function phone() {
  const files = new Map<string, { bytes: Uint8Array; mtime: number }>();
  const log: string[] = [];
  const pieces: number[] = [];
  const hooks: { before?: (op: string, key: string) => unknown } = {};
  const key = (directory: string, path: string) => `${directory}/${path}`;
  const step = async (op: string, k: string) => { log.push(`${op} ${k}`); await hooks.before?.(op, k); };
  let state = 'granted', answer = 'granted', now = 1_000_000_000;
  const put = async (op: string, o: { path: string; directory: string; data: string }, append: boolean) => {
    const k = key(o.directory, o.path);
    await step(op, k);
    const more = decode(o.data), old = append ? (files.get(k)?.bytes ?? new Uint8Array()) : new Uint8Array();
    pieces.push(more.length);
    const all = new Uint8Array(old.length + more.length); all.set(old); all.set(more, old.length);
    files.set(k, { bytes: all, mtime: now });
  };
  const fs = {
    checkPermissions: vi.fn(async () => ({ publicStorage: state })),
    requestPermissions: vi.fn(async () => { state = answer; return { publicStorage: state }; }),
    writeFile: (o: { path: string; directory: string; data: string }) => put('write', o, false),
    appendFile: (o: { path: string; directory: string; data: string }) => put('append', o, true),
    stat: async (o: { path: string; directory: string }) => { const k = key(o.directory, o.path); await step('stat', k); const f = files.get(k); if (!f) throw err(MISSING); return { size: f.bytes.length }; },
    rename: async (o: { from: string; to: string; directory: string; toDirectory: string }) => {
      const a = key(o.directory, o.from), b = key(o.toDirectory, o.to);
      await step('rename', b);
      const f = files.get(a); if (!f) throw err(MISSING);
      files.set(b, f); files.delete(a);
    },
    deleteFile: async (o: { path: string; directory: string }) => { const k = key(o.directory, o.path); await step('delete', k); if (!files.delete(k)) throw err(MISSING); },
    readdir: async (o: { path: string; directory: string }) => {
      const p = `${key(o.directory, o.path)}/`;
      return { files: [...files].filter(([k]) => k.startsWith(p)).map(([k, f]) => ({ name: k.slice(p.length), type: 'file', mtime: f.mtime })) };
    },
    getUri: async (o: { path: string; directory: string }) => ({ uri: `file:///${key(o.directory, o.path)}` }),
  };
  const share = { share: vi.fn(async (_: { files: string[] }) => ({ activityType: 'com.example.app' })) };
  let id = 0;
  const web = vi.fn(async (_b: Blob, _n: string) => undefined);
  const plugins = vi.fn(async () => ({ fs, share }));
  const deps = { native: () => true, plugins, web, now: () => now, id: () => (++id).toString(16).padStart(16, '0') } as unknown as SaveDeps;
  return {
    files, log, pieces, hooks, fs, share, web, plugins, save: createSaver(deps),
    webSave: createSaver({ ...deps, native: () => false }),
    permission: (s: string, a = s) => { state = s; answer = a; },
    later: (ms: number) => { now += ms; },
    names: () => [...files.keys()].sort(),
    noDocuments: () => { hooks.before = (op, k) => { if (op === 'write' && k.startsWith('DOCUMENTS')) throw err('OS-PLUG-FILE-0013'); }; },
  };
}

describe('saveToPhone on the phone', () => {
  for (const size of [0, 1, PIECE - 1, PIECE, PIECE + 1, 2 * PIECE, 2 * PIECE + 5]) {
    it(`writes ${size} bytes exactly, in pieces`, async () => {
      const p = phone(), body = data(size);
      expect(await p.save(new Blob([body]), 'a.bin')).toEqual({ where: 'Documents/Rabtix' });
      expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a.bin']);
      const got = p.files.get('DOCUMENTS/Rabtix/a.bin')!.bytes;
      expect(got.length).toBe(size);
      expect(got.every((b, i) => b === body[i])).toBe(true);
      expect(Math.max(...p.pieces)).toBeLessThanOrEqual(PIECE);
      expect(p.pieces.slice(0, -2).every((n) => n % 3 === 0)).toBe(true);
    });
  }

  it('never reads the whole file at once', async () => {
    const p = phone(), blob = new Blob([data(3 * PIECE + 7)]), slices: number[] = [];
    const slice = blob.slice.bind(blob);
    blob.arrayBuffer = () => { throw new Error('whole'); };
    blob.slice = (a, b) => { const s = slice(a, b); slices.push(s.size); return s; };
    await p.save(blob, 'a.bin');
    expect(slices).toEqual([PIECE, PIECE, PIECE, 7]);
  });

  it('writes under a temporary name and renames only when every byte is there', async () => {
    const p = phone();
    await p.save(new Blob([data(PIECE + 1)]), 'a.bin');
    const writes = p.log.filter((l) => /^(write|append|rename)/.test(l));
    expect(writes.slice(0, 2)).toEqual([
      'write DOCUMENTS/Rabtix/dashy-0000000000000001.part', 'append DOCUMENTS/Rabtix/dashy-0000000000000001.part']);
    expect(writes[2]).toBe('rename DOCUMENTS/Rabtix/a.bin');
  });

  it('never overwrites: name (2).ext, name (3).ext', async () => {
    const p = phone();
    for (const n of [1, 2, 3]) await p.save(new Blob([data(n)]), 'a.txt');
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a (2).txt', 'DOCUMENTS/Rabtix/a (3).txt', 'DOCUMENTS/Rabtix/a.txt']);
    expect(p.files.get('DOCUMENTS/Rabtix/a.txt')!.bytes.length).toBe(1);
  });

  it('two saves of the same name at the same time keep both files', async () => {
    const p = phone();
    await Promise.all([p.save(new Blob([data(5)]), 'a.txt'), p.save(new Blob([data(6)]), 'a.txt')]);
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a (2).txt', 'DOCUMENTS/Rabtix/a.txt']);
  });

  it('a name whose check fails for another reason counts as taken', async () => {
    const p = phone();
    p.hooks.before = (op, k) => { if (op === 'stat' && k.endsWith('/a.txt')) throw err('OS-PLUG-FILE-0013'); };
    await p.save(new Blob(['x']), 'a.txt');
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a (2).txt']);
  });

  it('a failure in the middle removes the temporary file, everywhere', async () => {
    const p = phone();
    p.hooks.before = (op) => { if (op === 'append') throw err('OS-PLUG-FILE-0013', 'ENOSPC'); };
    await expect(p.save(new Blob([data(PIECE * 2)]), 'a.bin')).rejects.toThrow('ENOSPC');
    expect(p.names()).toEqual([]);
    expect(p.share.share).not.toHaveBeenCalled();
  });

  it('a short write is a failure, not a finished file', async () => {
    const p = phone();
    const stat = p.fs.stat;
    p.fs.stat = async (o) => (o.path.endsWith('.part') ? { size: 1 } : stat(o));
    await expect(p.save(new Blob([data(10)]), 'a.bin')).rejects.toThrow();
    expect(p.names()).toEqual([]);
  });

  it('a rename that dies half way leaves nothing with the final name', async () => {
    const p = phone();
    p.fs.rename = async (o) => { p.files.set(`${o.toDirectory}/${o.to}`, { bytes: data(3), mtime: 0 }); throw err('OS-PLUG-FILE-0013'); };
    await expect(p.save(new Blob([data(10)]), 'a.bin')).rejects.toThrow();
    expect(p.names()).toEqual([]);
  });

  it('asks for the permission only when the phone needs it, once for two saves', async () => {
    const p = phone();
    await p.save(new Blob(['x']), 'a');
    expect(p.fs.requestPermissions).not.toHaveBeenCalled();
    p.permission('prompt', 'granted');
    await Promise.all([p.save(new Blob(['x']), 'b'), p.save(new Blob(['x']), 'c')]);
    expect(p.fs.requestPermissions).toHaveBeenCalledTimes(1);
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a', 'DOCUMENTS/Rabtix/b', 'DOCUMENTS/Rabtix/c']);
  });

  it('permission refused: same bytes through the cache and the share sheet', async () => {
    const p = phone(), body = data(PIECE + 9);
    p.permission('prompt', 'denied');
    const r = await p.save(new Blob([body]), 'a.bin');
    expect(p.share.share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///CACHE/Rabtix/a.bin'] }));
    expect([...p.files.get('CACHE/Rabtix/a.bin')!.bytes].length).toBe(body.length);
    expect(p.names()).toEqual(['CACHE/Rabtix/a.bin']);
    expect(savedText(r.where)).toBe('Sent to the app you chose');
  });

  it('Documents refused by the platform: the share sheet', async () => {
    const p = phone();
    p.noDocuments();
    await p.save(new Blob(['x']), 'a.txt');
    expect(p.share.share).toHaveBeenCalledTimes(1);
  });

  it('closing the share sheet is an AbortError; so is a sheet that closed without an app', async () => {
    const p = phone();
    p.noDocuments();
    p.share.share.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(p.save(new Blob(['x']), 'a.txt')).rejects.toMatchObject({ name: 'AbortError' });
    p.share.share.mockResolvedValueOnce({ activityType: '' });
    await expect(p.save(new Blob(['x']), 'a.txt')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a share sheet that cannot open is a real failure and leaves no file', async () => {
    const p = phone();
    p.noDocuments();
    p.share.share.mockRejectedValueOnce(new Error('No app'));
    const e = await p.save(new Blob(['x']), 'a.txt').catch((x: unknown) => x);
    expect(e).toMatchObject({ message: 'No app', name: 'Error' });
    expect(p.names()).toEqual([]);
  });

  it('the next save clears old cache files and abandoned temporary files, but not a file shared a moment ago or the owner\'s files', async () => {
    const p = phone();
    p.files.set('CACHE/Rabtix/old.bin', { bytes: data(1), mtime: 0 });
    p.files.set('CACHE/Rabtix/fresh.bin', { bytes: data(1), mtime: 1_000_000_000 });
    p.files.set('DOCUMENTS/Rabtix/dashy-00000000000000ff.part', { bytes: data(1), mtime: 0 });
    p.files.set('DOCUMENTS/Rabtix/mine.part', { bytes: data(1), mtime: 0 });
    await p.save(new Blob(['x']), 'a.txt');
    expect(p.names()).toEqual(['CACHE/Rabtix/fresh.bin', 'DOCUMENTS/Rabtix/a.txt', 'DOCUMENTS/Rabtix/mine.part']);
  });

  it('a save that starts during another leaves the other one\'s temporary file alone', async () => {
    const p = phone();
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; });
    p.hooks.before = (op) => (op === 'append' ? held : undefined);
    const slow = p.save(new Blob([data(PIECE + 1)]), 'big.bin');
    await new Promise((r) => setTimeout(r));
    const quick = p.save(new Blob(['x']), 'a.txt');
    await new Promise((r) => setTimeout(r));
    go();
    await Promise.all([slow, quick]);
    expect(p.files.get('DOCUMENTS/Rabtix/big.bin')!.bytes.length).toBe(PIECE + 1);
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/a.txt', 'DOCUMENTS/Rabtix/big.bin']);
  });

  it('stopped in the middle: no more pieces, no file, no share sheet', async () => {
    const p = phone(), c = new AbortController();
    p.hooks.before = (op) => { if (op === 'append') c.abort(); };
    await expect(p.save(new Blob([data(PIECE * 4)]), 'a.bin', c.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(p.log.filter((l) => l.startsWith('append'))).toHaveLength(1);
    expect(p.names()).toEqual([]);
    expect(p.share.share).not.toHaveBeenCalled();
  });

  it('stopped after the last piece: the file never gets its name', async () => {
    const p = phone(), c = new AbortController();
    p.hooks.before = (op) => { if (op === 'stat') c.abort(); };
    await expect(p.save(new Blob(['x']), 'a.txt', c.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(p.names()).toEqual([]);
  });

  it('a hostile name stays inside the folder', async () => {
    const p = phone();
    await p.save(new Blob(['x']), '../../evil.txt');
    expect(p.names()).toEqual(['DOCUMENTS/Rabtix/evil.txt']);
  });
});

describe('names', () => {
  for (const [from, to] of [
    ['report.pdf', 'report.pdf'], ['..\\..\\evil.txt', 'evil.txt'], ['/etc/passwd', 'passwd'], ['..', 'file'], ['', 'file'], ['a/', 'file'], ['...', 'file'],
    ['.hidden', 'hidden'], ['a\u0000b\nc.txt', 'a_b_c.txt'], ['C:evil?.txt', 'C_evil_.txt'], ['photo\u202Egpj.exe', 'photo_gpj.exe'], ['a\ud800.txt', 'a_.txt'],
    ['تقرير العمل.pdf', 'تقرير العمل.pdf'], ['👨‍👩‍👧 عائلة.jpg', '👨‍👩‍👧 عائلة.jpg'],
  ]) it(`${JSON.stringify(from)} becomes ${to}`, () => expect(safeName(from)).toBe(to));

  it('is cut to 255 bytes, whole characters only, keeping the ending and the number', () => {
    for (const ch of ['a', 'ش', '😀']) for (const n of [1, 2, 999]) {
      const s = numbered(safeName(`${ch.repeat(300)}.jpeg`), n);
      expect(bytesOf(s)).toBeLessThanOrEqual(255);
      expect(bytesOf(s)).toBeGreaterThan(240);
      expect(s.endsWith(n > 1 ? ` (${n}).jpeg` : '.jpeg')).toBe(true);
      expect(s).not.toMatch(/\p{Cs}/u);
    }
    expect(bytesOf(numbered(safeName(`a.${'x'.repeat(400)}`), 2))).toBeLessThanOrEqual(255);
  });
});

describe('saveToPhone in a browser', () => {
  it('uses the browser way with the name as given and never loads the plugins', async () => {
    const p = phone(), blob = new Blob(['x']);
    expect(await p.webSave(blob, 'a.txt')).toEqual({ where: '' });
    expect(p.web).toHaveBeenCalledWith(blob, 'a.txt');
    expect(p.plugins).not.toHaveBeenCalled();
    expect(savedText('')).toBe('Saved');
    p.web.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }));
    await expect(p.webSave(blob, 'a.txt')).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('saveToPhone: the browser way', () => {
  const blob = new Blob(['hi']);
  const set = (k: string, v: unknown) => Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); });
  afterEach(() => { set('canShare', undefined); set('share', undefined); vi.restoreAllMocks(); });

  it('uses the share sheet when files can be shared', async () => {
    const share = vi.fn(async () => undefined);
    set('canShare', () => true); set('share', share);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await saveToPhone(blob, 'a.txt');
    expect(share).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  });

  it('rethrows an AbortError (the user dismissed the sheet) and does not download', async () => {
    set('canShare', () => true); set('share', vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await expect(saveToPhone(blob, 'a.txt')).rejects.toMatchObject({ name: 'AbortError' });
    expect(click).not.toHaveBeenCalled();
  });

  it('falls back to a download when sharing is unavailable or fails', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    set('canShare', undefined);
    await saveToPhone(blob, 'a.txt');
    expect(click).toHaveBeenCalledTimes(1);
    set('canShare', () => true); set('share', vi.fn(async () => { throw new Error('NotAllowedError'); }));
    await saveToPhone(blob, 'a.txt');
    expect(click).toHaveBeenCalledTimes(2);
  });
});
