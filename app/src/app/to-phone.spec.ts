import { createDownloader, type Download, type Sender } from './to-phone';
import { toBase64 } from './bytes';

const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const deferred = <T = unknown>() => { let resolve!: (v: T) => void, reject!: (e: Error) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

describe('downloader', () => {
  const makeData = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255);

  function server(data: Uint8Array) {
    const calls: Record<string, unknown>[] = [];
    let online = true, wake: (() => void)[] = [];
    const hooks: { read?: (i: number) => Promise<unknown> | void; sizeAt?: Record<number, number> } = {};
    const sender: Sender = {
      online: () => online,
      whenOnline: () => (online ? Promise.resolve() : new Promise<void>((r) => wake.push(r))),
      async send(cmd, args = {}) {
        if (cmd !== 'file.read') throw new Error('?');
        if (!online) throw new Error('Not connected to your laptop.');
        const i = calls.push(args) - 1;
        await hooks.read?.(i);
        const off = args['offset'] as number, len = Math.min(args['length'] as number, 262_144);
        const part = data.slice(off, off + len);
        return { data: toBase64(part), size: hooks.sizeAt?.[i] ?? data.length, eof: off + len >= data.length };
      },
    };
    return { sender, calls, hooks, setOnline(v: boolean) { online = v; if (v) { wake.forEach((r) => r()); wake = []; } } };
  }

  function make(data: Uint8Array) {
    const s = server(data);
    const save = vi.fn(async (_b: Blob, _n: string) => undefined);
    const changes: Download[][] = [];
    const dl = createDownloader({ sender: s.sender, save, backoff: () => 0, onChange: (d) => changes.push(d) });
    return { s, save, dl, changes };
  }

  it('reads sequential ranges until eof, assembles identical bytes and saves once', async () => {
    const data = makeData(600_000);
    const { s, save, dl } = make(data);
    dl.start('x.bin', 600_000);
    await flush(100);
    expect(s.calls.map((c) => [c['offset'], c['length']])).toEqual([[0, 262_144], [262_144, 262_144], [524_288, 262_144]]);
    expect(dl.list()[0].state).toBe('ready');
    expect(save).not.toHaveBeenCalled(); // only the user's Save tap hands it over
    await dl.save('x.bin');
    expect(save).toHaveBeenCalledTimes(1);
    const [blob, name] = save.mock.calls[0];
    expect(name).toBe('x.bin');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(data);
    expect(dl.list()[0]).toMatchObject({ state: 'done', got: 600_000, size: 600_000 });
  });

  it('refuses files over 200 MB before any command', async () => {
    const { s, save, dl } = make(makeData(10));
    dl.start('big.bin', 209_715_201);
    await flush();
    expect(s.calls.length).toBe(0);
    expect(save).not.toHaveBeenCalled();
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: 'That file is too big to save on the phone (200 MB limit).' });
    dl.start('ok.bin', 209_715_200);
    await flush();
    expect(s.calls.length).toBe(1);
  });

  it('advances by the bytes received, not the requested length', async () => {
    const data = makeData(1000);
    const s = server(data);
    const orig = s.sender.send;
    s.sender.send = async (c, a, t) => { const r = (await orig(c, a, t)) as { data: string; size: number; eof: boolean }; return (a?.['offset'] === 0) ? { data: toBase64(data.slice(0, 400)), size: 1000, eof: false } : r; };
    const save = vi.fn(async () => undefined);
    const dl = createDownloader({ sender: s.sender, save, backoff: () => 0, onChange: () => {} });
    dl.start('a', 1000);
    await flush(50);
    expect(s.calls.map((c) => c['offset'])).toEqual([0, 400]);
    expect(dl.list()[0]).toMatchObject({ state: 'ready', got: 1000 });
  });

  it('fails when the file size changes between replies', async () => {
    const { s, save, dl } = make(makeData(600_000));
    s.hooks.sizeAt = { 1: 600_001 };
    dl.start('x', 600_000);
    await flush(100);
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: 'That file changed while saving it.' });
    expect(save).not.toHaveBeenCalled();
  });

  it('cancels: no further reads, no save', async () => {
    const { s, save, dl } = make(makeData(600_000));
    const d = deferred();
    s.hooks.read = (i) => (i === 1 ? d.promise : undefined);
    dl.start('x', 600_000);
    await flush();
    dl.cancel('x');
    d.resolve(undefined);
    await flush(100);
    expect(s.calls.length).toBe(2);
    expect(save).not.toHaveBeenCalled();
    expect(dl.list()[0].state).toBe('cancelled');
  });

  it('resumes from its own count after a reconnect', async () => {
    const data = makeData(600_000);
    const { s, save, dl } = make(data);
    const d = deferred();
    s.hooks.read = (i) => (i === 1 ? d.promise : undefined);
    dl.start('x', 600_000);
    await flush();
    s.setOnline(false);
    d.reject(new Error('Connection lost.'));
    await flush(50);
    expect(dl.list()[0].state).toBe('waiting');
    s.setOnline(true);
    await flush(100);
    expect(s.calls.map((c) => c['offset'])).toEqual([0, 262_144, 262_144, 524_288]);
    await dl.save('x');
    expect(new Uint8Array(await save.mock.calls[0][0].arrayBuffer())).toEqual(data);
  });

  it('shows the laptop message when the file is gone', async () => {
    const { s, dl, save } = make(makeData(10));
    s.hooks.read = () => { throw new Error("That file isn't in the To phone folder any more."); };
    dl.start('x', 10);
    await flush(50);
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: "That file isn't in the To phone folder any more." });
    expect(save).not.toHaveBeenCalled();
  });

  it('fails after repeated read errors', async () => {
    const { s, dl } = make(makeData(10));
    s.hooks.read = () => { throw new Error('The laptop took too long to respond.'); };
    dl.start('x', 10);
    await flush(100);
    expect(s.calls.length).toBe(3);
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: 'The laptop took too long to respond.' });
  });

  it('handles an empty file', async () => {
    const e = make(new Uint8Array(0));
    e.dl.start('e', 0);
    await flush(50);
    expect(e.dl.list()[0].state).toBe('ready');
    await e.dl.save('e');
    expect(e.save).toHaveBeenCalledTimes(1);
  });

  it('becomes done only after save resolves; a dismissed share sheet stays ready; a real failure can be retried', async () => {
    const { dl, save } = make(makeData(10));
    dl.start('x', 10);
    await flush(50);
    const d = deferred();
    save.mockImplementationOnce(() => d.promise as Promise<undefined>);
    const p = dl.save('x');
    await flush();
    expect(dl.list()[0].state).toBe('saving');
    void dl.save('x'); // a second tap while saving does nothing
    d.resolve(undefined);
    await p;
    expect(dl.list()[0].state).toBe('done');
    expect(save).toHaveBeenCalledTimes(1);

    const b = make(makeData(10));
    b.dl.start('x', 10);
    await flush(50);
    b.save.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }));
    await b.dl.save('x');
    expect(b.dl.list()[0]).toMatchObject({ state: 'ready' });
    b.save.mockRejectedValueOnce(new Error('nope'));
    await b.dl.save('x');
    expect(b.dl.list()[0]).toMatchObject({ state: 'failed', error: "Couldn't save that file on this phone." });
    await b.dl.save('x'); // Retry
    expect(b.dl.list()[0].state).toBe('done');
  });

  it('cancel during a save: the save is told to stop, its late answer changes nothing, and the file can be fetched again', async () => {
    const { dl, save } = make(makeData(10));
    dl.start('x', 10);
    await flush(50);
    const d = deferred();
    save.mockImplementationOnce(() => d.promise as Promise<undefined>);
    const p = dl.save('x');
    dl.clearFinished(); // a row being saved is not finished
    dl.start('x', 10); // nor may it be replaced
    expect(dl.list().map((x) => x.state)).toEqual(['saving']);
    dl.cancel('x');
    const signal = (save.mock.calls[0] as unknown[])[2] as AbortSignal;
    expect(signal.aborted).toBe(true);
    dl.start('x', 10);
    await flush(50);
    d.resolve(undefined);
    expect(await p).toBeNull();
    expect(dl.list()).toHaveLength(1);
    expect(dl.list()[0].state).toBe('ready');
  });

  it('runs two downloads at once and queues the rest', async () => {
    const { s, dl } = make(makeData(10));
    const d = deferred();
    s.hooks.read = () => d.promise;
    for (const n of ['a', 'b', 'c', 'd', 'e']) dl.start(n, 10);
    await flush();
    expect(s.calls.length).toBe(2);
    expect(dl.list().map((x) => x.state)).toEqual(['reading', 'reading', 'queued', 'queued', 'queued']);
    d.resolve(undefined);
    await flush(100);
    expect(dl.list().every((x) => x.state === 'ready')).toBe(true);
    expect(s.calls.length).toBe(5);
  });

  it('fails (never loops) on an empty reply that is not the end', async () => {
    const s = server(makeData(10));
    s.sender.send = async (_c, a) => { s.calls.push(a ?? {}); return { data: '', size: 10, eof: false }; };
    const dl = createDownloader({ sender: s.sender, save: vi.fn(async () => undefined), backoff: () => 0, onChange: () => {} });
    dl.start('x', 10);
    await flush(100);
    expect(s.calls.length).toBe(1);
    expect(dl.list()[0].state).toBe('failed');
  });

  it('fails when eof arrives with fewer bytes than the size', async () => {
    const s = server(makeData(10));
    s.sender.send = async () => ({ data: toBase64(makeData(4)), size: 10, eof: true });
    const dl = createDownloader({ sender: s.sender, save: vi.fn(async () => undefined), backoff: () => 0, onChange: () => {} });
    dl.start('x', 10);
    await flush(50);
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: 'That file changed while saving it.' });
  });

  it('cancelling a ready download releases it and never saves', async () => {
    const { dl, save } = make(makeData(10));
    dl.start('x', 10);
    await flush(50);
    dl.cancel('x');
    await dl.save('x');
    expect(save).not.toHaveBeenCalled();
    expect(dl.list()[0].state).toBe('cancelled');
  });
});
