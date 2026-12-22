import { createDownloader, createUploader, type Download, type Sender, type Upload } from './transfer-engine';
import { toBase64, fromBase64 } from './bytes';

const GONE = "That transfer isn't running any more.";
const SAVE = "The laptop couldn't save that file.";
const ORDER = 'That file got out of order. Try again.';
const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const deferred = <T = unknown>() => { let resolve!: (v: T) => void, reject!: (e: Error) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const fakeFile = (name: string, size: number) => ({ name, size }) as unknown as File;
const defaultRead = async (_f: File | Blob, s: number, e: number) => Uint8Array.from({ length: e - s }, (_, i) => (s + i) & 255);
const readFake = vi.fn(defaultRead);

// A tiny laptop: it follows the agent's rules (offsets must match, status reports `received`).
function laptop() {
  const t = new Map<string, { received: number; size: number; name: string }>();
  let n = 0;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  const hooks: { chunk?: (a: Record<string, unknown>, i: number) => Promise<unknown> | void; status?: () => Promise<unknown> | void; end?: () => Promise<unknown> | void; begin?: () => Promise<unknown> | void } = {};
  let chunkCount = 0, online = true;
  let wake: (() => void)[] = [];
  const sender: Sender = {
    online: () => online,
    whenOnline: () => (online ? Promise.resolve() : new Promise<void>((r) => wake.push(r))),
    async send(cmd, args = {}) {
      calls.push({ cmd, args });
      if (!online) throw new Error('Not connected to your laptop.');
      if (cmd === 'file.begin') { await hooks.begin?.(); const id = `f${++n}`; t.set(id, { received: 0, size: args['size'] as number, name: args['name'] as string }); return { fileId: id, received: 0 }; }
      const x = t.get(args['fileId'] as string);
      if (cmd === 'file.chunk') {
        const i = chunkCount++;
        if (!x) throw new Error(GONE);
        if (args['offset'] !== x.received) throw new Error(ORDER);
        const bytes = fromBase64(args['data'] as string);
        const apply = () => { x.received += bytes.length; return { received: x.received }; };
        try { await hooks.chunk?.(args, i); } // a hook may stall or throw (nothing written then)
        catch (e) { if ((e as Error).message === SAVE) t.delete(args['fileId'] as string); throw e; } // the real agent drops the transfer on a save error
        return apply();
      }
      if (cmd === 'file.status') { await hooks.status?.(); return x ? { received: x.received, size: x.size, name: x.name } : null; }
      if (cmd === 'file.end') { try { await hooks.end?.(); } catch (e) { if ((e as Error).message === SAVE) t.delete(args['fileId'] as string); throw e; } if (!x) throw new Error(GONE); if (x.received !== x.size) throw new Error("That file didn't arrive completely."); t.delete(args['fileId'] as string); return { name: `saved-${x.name}` }; }
      if (cmd === 'file.cancel') { const had = t.delete(args['fileId'] as string); void had; return { saved: false }; }
      throw new Error('?');
    },
  };
  return {
    sender, calls, t, hooks,
    setOnline(v: boolean) { online = v; if (v) { wake.forEach((r) => r()); wake = []; } },
    cmds: (c: string) => calls.filter((x) => x.cmd === c),
  };
}

function setup(over: { chunk?: number; maxParallel?: number; resumeTries?: number } = {}) {
  const l = laptop();
  const changes: Upload[][] = [];
  const up = createUploader({ sender: l.sender, read: readFake, backoff: () => 0, onChange: (u) => changes.push(u), ...over });
  return { l, up, changes, last: () => up.list() };
}

describe('uploader', () => {
  beforeEach(() => { readFake.mockReset(); readFake.mockImplementation(defaultRead); });

  it('sends a 600 000 byte file as three chunks and shows the saved name', async () => {
    const { l, up } = setup();
    up.add([fakeFile('a.bin', 600_000)]);
    await flush(100);
    expect(l.cmds('file.chunk').map((c) => c.args['offset'])).toEqual([0, 262_144, 524_288]);
    expect(l.cmds('file.begin')[0].args).toEqual({ name: 'a.bin', size: 600_000 });
    expect(up.list()[0]).toMatchObject({ state: 'done', sent: 600_000, savedAs: 'saved-a.bin' });
    const data = l.cmds('file.chunk').map((c) => fromBase64(c.args['data'] as string));
    expect(data.map((d) => d.length)).toEqual([262_144, 262_144, 75_712]);
    expect(data[1][0]).toBe(262_144 & 255);
  });

  it('keeps chunks of one file strictly sequential', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = (_a, i) => (i === 0 ? d.promise : undefined);
    up.add([fakeFile('a.bin', 600_000)]);
    await flush();
    expect(l.cmds('file.chunk').length).toBe(1);
    expect(readFake).toHaveBeenCalledTimes(1);
    d.resolve(undefined);
    await flush(100);
    expect(l.cmds('file.chunk').length).toBe(3);
  });

  it('runs two files at once and holds the third; 20 queued never exceed maxParallel', async () => {
    const { l, up } = setup();
    const gate = deferred();
    l.hooks.begin = () => gate.promise;
    up.add([fakeFile('1', 10), fakeFile('2', 10), fakeFile('3', 10)]);
    await flush();
    expect(l.cmds('file.begin').length).toBe(2);
    expect(up.list().map((u) => u.state)).toEqual(['sending', 'sending', 'queued']);
    gate.resolve(undefined);
    await flush(100);
    expect(up.list().map((u) => u.state)).toEqual(['done', 'done', 'done']);

    const { l: l2, up: up2 } = setup();
    let live = 0, peak = 0;
    l2.hooks.begin = async () => { live++; peak = Math.max(peak, live); await Promise.resolve(); await Promise.resolve(); };
    l2.hooks.end = () => { live--; };
    up2.add(Array.from({ length: 20 }, (_, i) => fakeFile(`f${i}`, 5)));
    await flush(600);
    expect(peak).toBeLessThanOrEqual(2);
    expect(up2.list().every((u) => u.state === 'done')).toBe(true);
  });

  it('follows the laptop count in progress', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = (_a, i) => (i === 1 ? d.promise : undefined);
    up.add([fakeFile('a', 600_000)]);
    await flush();
    expect(up.list()[0].sent).toBe(262_144);
    d.resolve(undefined);
    await flush(100);
    expect(up.list()[0].sent).toBe(600_000);
  });

  it('resumes from the laptop count even when the failed chunk was actually written', async () => {
    const { l, up } = setup();
    const orig = l.sender.send;
    let failed = false;
    l.sender.send = async (cmd, args, t) => {
      const r = await orig(cmd, args, t);
      if (cmd === 'file.chunk' && args?.['offset'] === 262_144 && !failed) { failed = true; throw new Error('The laptop took too long to respond.'); }
      return r;
    };
    up.add([fakeFile('a', 600_000)]);
    await flush(100);
    expect(l.cmds('file.chunk').map((c) => c.args['offset'])).toEqual([0, 262_144, 524_288]); // 262144 not resent
    expect(l.cmds('file.status').length).toBe(1);
    expect(up.list()[0].state).toBe('done');
  });

  it('asks status after an out-of-order error and resumes', async () => {
    const { l, up } = setup();
    l.hooks.chunk = (_a, i) => { if (i === 1) { l.t.get('f1')!.received += 262_144; throw new Error(ORDER); } };
    up.add([fakeFile('a', 600_000)]);
    await flush(100);
    expect(l.cmds('file.status').length).toBe(1);
    expect(l.cmds('file.chunk').map((c) => c.args['offset'])).toEqual([0, 262_144, 524_288]);
    expect(up.list()[0].state).toBe('done');
  });

  it('fails after three failed resumes and retry restarts from file.begin', async () => {
    const { l, up } = setup();
    l.hooks.chunk = () => { throw new Error('The laptop took too long to respond.'); };
    up.add([fakeFile('a', 1000)]);
    await flush(100);
    const u = up.list()[0];
    expect(u.state).toBe('failed');
    expect(u.error).toBe('The laptop took too long to respond.');
    expect(l.cmds('file.chunk').length).toBe(3);
    l.hooks.chunk = undefined;
    up.retry(u.id);
    await flush(100);
    expect(l.cmds('file.begin').length).toBe(2);
    expect(up.list()[0].state).toBe('done');
    expect(up.list()[0].error).toBeUndefined();
  });

  it('waits when offline and resumes through file.status without duplicate bytes', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = (_a, i) => (i === 1 ? d.promise : undefined);
    up.add([fakeFile('a', 600_000)]);
    await flush();
    l.setOnline(false);
    d.reject(new Error('Connection lost.'));
    await flush(50);
    expect(up.list()[0].state).toBe('waiting');
    const before = l.calls.length;
    l.setOnline(true);
    await flush(100);
    expect(l.calls.slice(before)[0].cmd).toBe('file.status');
    expect(up.list()[0].state).toBe('done');
    expect(l.cmds('file.chunk').map((c) => c.args['offset'])).toEqual([0, 262_144, 262_144, 524_288]);
  });

  it('restarts once from file.begin when the laptop forgot the transfer', async () => {
    const { l, up } = setup();
    l.hooks.chunk = (_a, i) => { if (i === 1) { l.t.clear(); throw new Error(GONE); } };
    up.add([fakeFile('a', 600_000)]);
    await flush(100);
    expect(l.cmds('file.begin').length).toBe(2);
    expect(up.list()[0].state).toBe('done');
    // a second expiry fails it
    const s2 = setup();
    s2.l.hooks.chunk = () => { s2.l.t.clear(); throw new Error(GONE); };
    s2.up.add([fakeFile('a', 600_000)]);
    await flush(100);
    expect(s2.l.cmds('file.begin').length).toBe(2);
    expect(s2.up.list()[0]).toMatchObject({ state: 'failed', error: GONE });
  });

  it('cancels mid-chunk: no more reads, file.cancel sent', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = (_a, i) => (i === 0 ? d.promise : undefined);
    up.add([fakeFile('a', 600_000)]);
    await flush();
    up.cancel(up.list()[0].id);
    await flush();
    d.resolve(undefined);
    await flush(100);
    expect(up.list()[0].state).toBe('cancelled');
    expect(readFake).toHaveBeenCalledTimes(1);
    expect(l.cmds('file.cancel')[0].args).toEqual({ fileId: 'f1' });
    expect(l.cmds('file.chunk').length).toBe(1);
  });

  it('marks a row done when the laptop says the cancelled file was already saved', async () => {
    const { l, up } = setup();
    const orig = l.sender.send;
    l.sender.send = async (cmd, args, t) => (cmd === 'file.cancel' ? { saved: true, name: 'a (2).bin' } : orig(cmd, args, t));
    const d = deferred();
    l.hooks.end = () => d.promise;
    up.add([fakeFile('a.bin', 10)]);
    await flush();
    up.cancel(up.list()[0].id);
    await flush();
    expect(up.list()[0]).toMatchObject({ state: 'done', savedAs: 'a (2).bin' });
  });

  it('cancel of a finished row is a no-op and cancel of a queued row sends nothing', async () => {
    const { l, up } = setup({ maxParallel: 1 });
    const d = deferred();
    l.hooks.begin = () => d.promise;
    up.add([fakeFile('a', 5), fakeFile('b', 5)]);
    await flush();
    up.cancel(up.list()[1].id);
    expect(up.list()[1].state).toBe('cancelled');
    expect(l.cmds('file.cancel').length).toBe(0);
    d.resolve(undefined);
    await flush(100);
    const done = up.list()[0];
    expect(done.state).toBe('done');
    up.cancel(done.id);
    expect(up.list()[0].state).toBe('done');
    expect(l.cmds('file.cancel').length).toBe(0);
    expect(l.cmds('file.begin').length).toBe(1);
  });

  it('cancelling while file.begin is in flight cancels the new transfer', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.begin = () => d.promise;
    up.add([fakeFile('a', 5)]);
    await flush();
    up.cancel(up.list()[0].id);
    d.resolve(undefined);
    await flush(50);
    expect(l.cmds('file.cancel')[0].args).toEqual({ fileId: 'f1' });
    expect(l.cmds('file.chunk').length).toBe(0);
  });

  it('handles add([]), empty files and too large files before any command', async () => {
    const { l, up } = setup();
    up.add([]);
    up.add([fakeFile('e', 0), fakeFile('big', 2_147_483_649)]);
    await flush();
    expect(l.calls.length).toBe(0);
    expect(up.list().map((u) => [u.state, u.error])).toEqual([
      ['failed', 'That file is empty.'],
      ['failed', 'That file is too large to send (2 GB limit).'],
    ]);
    up.add([fakeFile('ok', 2_147_483_648)]); // exactly 2 GB is allowed
    await flush();
    expect(l.cmds('file.begin').length).toBe(1);
    up.stopAll(); // do not let a 2 GB job keep running into other tests
  });

  it('fails a row when the file cannot be read', async () => {
    const { l, up } = setup();
    readFake.mockRejectedValueOnce(new Error('boom'));
    up.add([fakeFile('a', 10)]);
    await flush(50);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: "Couldn't read that file." });
    expect(l.cmds('file.cancel').length).toBe(1);
  });

  it('shows a begin failure as the row error', async () => {
    const { l, up } = setup();
    l.hooks.begin = () => { throw new Error("The laptop doesn't have enough free space for that file."); };
    up.add([fakeFile('a', 10)]);
    await flush(50);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: "The laptop doesn't have enough free space for that file." });
  });

  it('clearFinished removes done, failed and cancelled only', async () => {
    const { l, up } = setup({ maxParallel: 1 });
    const d = deferred();
    l.hooks.begin = () => d.promise;
    up.add([fakeFile('e', 0), fakeFile('a', 5), fakeFile('b', 5)]);
    await flush();
    up.cancel(up.list()[2].id);
    up.clearFinished();
    expect(up.list().map((u) => u.name)).toEqual(['a']);
    d.resolve(undefined);
    await flush(50);
    up.clearFinished();
    expect(up.list()).toEqual([]);
  });

  it('never reads the whole file: a 2 GB file reads one chunk at a time', async () => {
    const { l, up } = setup({ maxParallel: 1 });
    const sizes: number[] = [];
    readFake.mockImplementation(async (_f, s, e) => { sizes.push(e - s); return new Uint8Array(1); });
    const d = deferred();
    l.hooks.chunk = (_a, i) => (i === 0 ? d.promise : undefined);
    up.add([fakeFile('huge', 2_147_483_648)]);
    await flush();
    expect(sizes).toEqual([262_144]);
    readFake.mockImplementation(async (_f, s, e) => Uint8Array.from({ length: e - s }, (_, i) => (s + i) & 255));
  });

  it('fails the end step plainly when the laptop says it did not arrive completely', async () => {
    const { l, up } = setup();
    l.hooks.end = () => { throw new Error("That file didn't arrive completely."); };
    up.add([fakeFile('a', 5)]);
    await flush(50);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: "That file didn't arrive completely." });
  });

  it('stopAll cancels everything without commands and clears the list', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = () => d.promise;
    up.add([fakeFile('a', 600_000), fakeFile('b', 5)]);
    await flush();
    const before = l.calls.length;
    up.stopAll();
    expect(up.list()).toEqual([]);
    d.resolve(undefined);
    await flush(50);
    expect(l.calls.length).toBe(before);
  });
});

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

describe('uploader: failures, ambiguity and memory', () => {
  beforeEach(() => { readFake.mockReset(); readFake.mockImplementation(defaultRead); });
  afterEach(() => vi.useRealTimers());

  it('a link lost during file.end after the laptop saved the file never saves it twice', async () => {
    const { l, up } = setup();
    let finalised = 0;
    l.hooks.end = () => { finalised++; l.t.delete('f1'); l.setOnline(false); throw new Error('Connection lost.'); };
    up.add([fakeFile('a.bin', 10)]);
    await flush(60);
    expect(up.list()[0].state).toBe('waiting');
    l.setOnline(true);
    await flush(60);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: "Couldn't confirm that the file arrived. Check the laptop's Dashy folder." });
    expect(l.cmds('file.begin').length).toBe(1);
    expect(finalised).toBe(1);
  });

  it('an end whose reply timed out (laptop saved it) fails as unconfirmed, never restarts', async () => {
    const { l, up } = setup();
    l.hooks.end = () => { l.t.delete('f1'); throw new Error('The laptop took too long to respond.'); };
    up.add([fakeFile('a.bin', 10)]);
    await flush(60);
    expect(up.list()[0].error).toContain("Couldn't confirm");
    expect(l.cmds('file.begin').length).toBe(1);
  });

  it('shows the laptop\'s own save error and does not restart or relabel it (chunk and end)', async () => {
    for (const where of ['chunk', 'end'] as const) {
      const { l, up } = setup();
      l.hooks[where] = () => { throw new Error(SAVE); };
      up.add([fakeFile('a', 10)]);
      await flush(60);
      expect(up.list()[0]).toMatchObject({ state: 'failed', error: SAVE });
      expect(l.cmds('file.begin').length).toBe(1);
    }
    for (const m of ["The laptop doesn't have enough free space for that file.", "That name isn't allowed.", 'Too many transfers are running. Finish or cancel one first.']) {
      const { l, up } = setup();
      l.hooks.begin = () => { throw new Error(m); };
      up.add([fakeFile('a', 10)]);
      await flush(30);
      expect(up.list()[0].error).toBe(m);
    }
  });

  it('a slow link that writes every chunk but answers late still completes', async () => {
    const { l, up } = setup({ chunk: 1000 });
    const orig = l.sender.send;
    l.sender.send = async (cmd, args, t) => {
      const r = await orig(cmd, args, t);
      if (cmd === 'file.chunk') throw new Error('The laptop took too long to respond.');
      return r;
    };
    up.add([fakeFile('a', 10_000)]);
    await flush(400);
    expect(up.list()[0]).toMatchObject({ state: 'done', sent: 10_000 });
    expect(l.cmds('file.chunk').length).toBe(10); // nothing was sent twice
  });

  it('fails when file.status keeps failing', async () => {
    const { l, up } = setup();
    l.hooks.chunk = () => { throw new Error('The laptop took too long to respond.'); };
    l.hooks.status = () => { throw new Error('The laptop took too long to respond.'); };
    up.add([fakeFile('a', 10)]);
    await flush(100);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: 'The laptop took too long to respond.' });
    expect(l.cmds('file.status').length).toBe(3);
  });

  it('fails plainly when status says received more than the size', async () => {
    const { l, up } = setup();
    l.hooks.chunk = () => { throw new Error('The laptop took too long to respond.'); };
    l.hooks.status = () => { l.t.get('f1')!.received = 99; };
    up.add([fakeFile('a', 10)]);
    await flush(60);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: 'The laptop gave an odd answer.' });
  });

  it('maps an unreadable chunk (not bytes) to the read message', async () => {
    const { up } = setup();
    readFake.mockResolvedValueOnce(null as never);
    up.add([fakeFile('a', 10)]);
    await flush(40);
    expect(up.list()[0]).toMatchObject({ state: 'failed', error: "Couldn't read that file." });
  });

  it('retry right after a failure starts a fresh transfer', async () => {
    const { l, up } = setup();
    l.hooks.begin = () => { throw new Error("The laptop doesn't have enough free space for that file."); };
    up.add([fakeFile('a', 10)]);
    await flush(30);
    l.hooks.begin = undefined;
    up.retry(up.list()[0].id);
    up.retry(up.list()[0].id); // a second tap while queued does nothing
    await flush(60);
    expect(l.cmds('file.begin').length).toBe(2);
    expect(up.list()[0].state).toBe('done');
  });

  it('honours saved:true in the reply to its own file.cancel after a failure', async () => {
    const { l, up } = setup();
    const orig = l.sender.send;
    l.sender.send = async (cmd, args, t) => (cmd === 'file.cancel' ? { saved: true, name: 'z (2)' } : orig(cmd, args, t));
    readFake.mockRejectedValueOnce(new Error('x'));
    up.add([fakeFile('a', 10)]);
    await flush(60);
    expect(up.list()[0]).toMatchObject({ state: 'done', savedAs: 'z (2)' });
  });

  it('cancelling while offline sends the cancel once the link is back', async () => {
    const { l, up } = setup();
    const d = deferred();
    l.hooks.chunk = () => d.promise;
    up.add([fakeFile('a', 600_000)]);
    await flush();
    l.setOnline(false);
    d.reject(new Error('Connection lost.'));
    await flush(40);
    expect(up.list()[0].state).toBe('waiting');
    up.cancel(up.list()[0].id);
    expect(l.cmds('file.cancel').length).toBe(0);
    l.setOnline(true);
    up.flushOrphans();
    await flush(20);
    expect(l.cmds('file.cancel')[0].args).toEqual({ fileId: 'f1' });
    expect(up.list()[0].state).toBe('cancelled');
  });

  it('uses the default backoff with fake timers and clears its timer when cancelled during the pause', async () => {
    vi.useFakeTimers();
    const l = laptop();
    const up = createUploader({ sender: l.sender, read: readFake, onChange: () => undefined });
    let n = 0;
    l.hooks.chunk = () => { if (n++ === 0) throw new Error('The laptop took too long to respond.'); };
    up.add([fakeFile('a', 10)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.cmds('file.chunk').length).toBe(1);
    expect(vi.getTimerCount()).toBe(1); // the backoff pause
    await vi.advanceTimersByTimeAsync(500);
    expect(up.list()[0].state).toBe('done');

    const l2 = laptop();
    const up2 = createUploader({ sender: l2.sender, read: readFake, onChange: () => undefined });
    l2.hooks.chunk = () => { throw new Error('The laptop took too long to respond.'); };
    up2.add([fakeFile('b', 10)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    up2.cancel(up2.list()[0].id);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not keep sent chunks alive (memory regression)', async () => {
    const v8 = await import('node:v8' as string).catch(() => null);
    const vm = await import('node:vm' as string).catch(() => null);
    if (!v8 || !vm) return; // not a node test runner
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const first: WeakRef<Uint8Array>[] = [];
    const l = laptop();
    const slowSend = l.sender.send;
    l.sender.send = async (c, a, t) => { await new Promise((r) => setTimeout(r, 0)); return slowSend(c, a, t); };
    const up = createUploader({
      sender: l.sender, chunk: 65_536,
      read: async (_f, s, e) => { const b = new Uint8Array(e - s).fill(1); if (first.length < 3) first.push(new WeakRef(b)); return b; },
      onChange: () => undefined,
    });
    up.add([fakeFile('big', 65_536 * 30)]);
    await new Promise((r) => setTimeout(r, 150));
    await vi.waitFor(() => expect(up.list()[0].state).toBe('done'), { timeout: 5000 });
    gc(); await new Promise((r) => setTimeout(r, 0)); gc();
    // the row is still listed, yet the early chunks must be collectable
    expect(first.map((w) => w.deref())).toEqual([undefined, undefined, undefined]);
  });
});
