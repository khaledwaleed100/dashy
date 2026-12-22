import { createDownloader, createUploader, type Download, type Sender, type Upload } from './transfer-engine';
import { toBase64, fromBase64 } from './bytes';

const GONE = "That transfer isn't running any more.";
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
        await hooks.chunk?.(args, i); // a hook may stall or throw (nothing written then)
        return apply();
      }
      if (cmd === 'file.status') { await hooks.status?.(); return x ? { received: x.received, size: x.size, name: x.name } : null; }
      if (cmd === 'file.end') { await hooks.end?.(); if (!x) throw new Error(GONE); if (x.received !== x.size) throw new Error("That file didn't arrive completely."); t.delete(args['fileId'] as string); return { name: `saved-${x.name}` }; }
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
    l.hooks.chunk = () => { throw new Error("The laptop couldn't save that file."); };
    up.add([fakeFile('a', 1000)]);
    await flush(100);
    const u = up.list()[0];
    expect(u.state).toBe('failed');
    expect(u.error).toBe("The laptop couldn't save that file.");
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
    expect(dl.list()[0].state).toBe('done');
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

  it('handles an empty file and a save failure', async () => {
    const e = make(new Uint8Array(0));
    e.dl.start('e', 0);
    await flush(50);
    expect(e.save).toHaveBeenCalledTimes(1);
    const { dl, save } = make(makeData(10));
    save.mockRejectedValueOnce(new Error('x'));
    dl.start('x', 10);
    await flush(50);
    expect(dl.list()[0]).toMatchObject({ state: 'failed', error: "Couldn't save that file." });
  });
});
