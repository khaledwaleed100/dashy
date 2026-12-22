import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { CONNECTION, Session } from './session';
import { Transfers, saveBlob } from './transfers';

const flush = async (n = 40) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const file = (name: string, bytes: number[]) => new File([new Uint8Array(bytes)], name);

function setup() {
  const state = signal<'idle' | 'connecting' | 'online' | 'reconnecting'>('online');
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  let received = 0;
  const send = vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    calls.push({ cmd, args });
    if (cmd === 'file.begin') return { fileId: 'f1', received: 0 };
    if (cmd === 'file.chunk') { received += atob(args['data'] as string).length; return { received }; }
    if (cmd === 'file.status') return { received, size: 3, name: 'a' };
    if (cmd === 'file.end') return { name: 'a (2).txt' };
    if (cmd === 'file.read') return { data: btoa('hello'), size: 5, eof: true };
    return { saved: false };
  });
  const paired = signal(true);
  const pairingId = signal('token-1');
  const say = vi.fn();
  TestBed.configureTestingModule({ providers: [
    { provide: CONNECTION, useValue: { state, send, badCode: signal(false) } },
    { provide: Session, useValue: { paired, pairingId, say } },
  ] });
  return { state, send, calls, paired, pairingId, say, svc: () => TestBed.inject(Transfers) };
}

describe('Transfers', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  it('uploads a real File with Blob.slice and exposes the row', async () => {
    const s = setup();
    const t = s.svc();
    t.add([file('a.txt', [1, 2, 3])]);
    await flush();
    expect(t.uploads()[0]).toMatchObject({ state: 'done', sent: 3, savedAs: 'a (2).txt' });
    expect(atob(s.calls.find((c) => c.cmd === 'file.chunk')!.args['data'] as string)).toBe('\u0001\u0002\u0003');
    expect(s.calls[0].args).toEqual({ name: 'a.txt', size: 3 });
    expect(s.say).not.toHaveBeenCalled(); // no toast for success
  });

  it('keeps working with no component (root service) and clears finished rows', async () => {
    const s = setup();
    const t = s.svc();
    t.add([file('a.txt', [1])]);
    await flush();
    t.clearFinished();
    expect(t.uploads()).toEqual([]);
  });

  it('says a failure once, at the end', async () => {
    const s = setup();
    s.send.mockRejectedValueOnce(new Error("The laptop doesn't have enough free space for that file."));
    const t = s.svc();
    t.add([file('a.txt', [1])]);
    await flush();
    expect(s.say).toHaveBeenCalledTimes(1);
    expect(s.say).toHaveBeenCalledWith("a.txt: The laptop doesn't have enough free space for that file.", true);
  });

  it('pauses while offline and resumes through file.status when online again', async () => {
    const s = setup();
    const t = s.svc();
    s.send.mockImplementationOnce(async (cmd, args) => { s.calls.push({ cmd, args }); s.state.set('reconnecting'); return { fileId: 'f1', received: 0 }; });
    t.add([file('a.txt', [1, 2, 3])]);
    await flush();
    expect(t.uploads()[0].state).toBe('waiting');
    expect(s.calls.map((c) => c.cmd)).toEqual(['file.begin']);
    s.state.set('online');
    TestBed.tick();
    await flush();
    expect(s.calls.map((c) => c.cmd)).toEqual(['file.begin', 'file.status', 'file.chunk', 'file.end']);
    expect(t.uploads()[0].state).toBe('done');
  });

  it('stops everything when unpaired', async () => {
    const s = setup();
    s.state.set('reconnecting');
    const t = s.svc();
    t.add([file('a.txt', [1, 2, 3])]);
    await flush();
    s.paired.set(false);
    TestBed.tick();
    await flush();
    expect(t.uploads()).toEqual([]);
    s.state.set('online');
    TestBed.tick();
    await flush();
    expect(s.calls.length).toBe(0);
  });

  it('downloads a laptop file, then saves it on the Save tap', async () => {
    const s = setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const t = s.svc();
    t.download('x.txt', 5);
    await flush();
    expect(t.downloads()[0]).toMatchObject({ name: 'x.txt', state: 'ready', got: 5 });
    expect(click).not.toHaveBeenCalled();
    await t.saveDownload('x.txt');
    expect(t.downloads()[0].state).toBe('done');
    expect(click).toHaveBeenCalledTimes(1);
    expect(s.calls[0]).toEqual({ cmd: 'file.read', args: { name: 'x.txt', offset: 0, length: 262_144 } });
    click.mockRestore();
  });

  it('refuses a big download without a command', async () => {
    const s = setup();
    const t = s.svc();
    t.download('big', 209_715_201);
    await flush();
    expect(s.calls.length).toBe(0);
    expect(t.downloads()[0].error).toBe('That file is too big to save on the phone (200 MB limit).');
  });

  it('stops everything with a clear message when paired with a different laptop, but keeps going for the same one', async () => {
    const s = setup();
    s.state.set('reconnecting');
    const t = s.svc();
    TestBed.tick();
    t.add([file('a.txt', [1, 2, 3])]);
    await flush();
    s.pairingId.set('token-1'); // same laptop paired again
    TestBed.tick();
    expect(t.uploads().length).toBe(1);
    s.pairingId.set('token-2');
    TestBed.tick();
    await flush();
    expect(t.uploads()).toEqual([]);
    expect(s.say).toHaveBeenCalledWith('Transfers stopped because you paired with a different laptop.', true);
    s.state.set('online');
    TestBed.tick();
    await flush();
    expect(s.calls.length).toBe(0); // nothing went to the new laptop
  });

  it('does not toast again when retrying an empty file', async () => {
    const s = setup();
    const t = s.svc();
    t.add([file('empty.txt', [])]);
    await flush();
    expect(s.say).toHaveBeenCalledTimes(1);
    t.retry(t.uploads()[0].id);
    t.clearFinished();
    t.add([file('e2.txt', [])]);
    await flush();
    expect(s.say).toHaveBeenCalledTimes(2); // one toast per failed row, never repeated for the first
  });
});

describe('saveBlob', () => {
  const blob = new Blob(['hi']);
  const set = (k: string, v: unknown) => Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); });
  afterEach(() => { set('canShare', undefined); set('share', undefined); vi.restoreAllMocks(); });

  it('uses the share sheet when files can be shared', async () => {
    const share = vi.fn(async () => undefined);
    set('canShare', () => true); set('share', share);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await saveBlob(blob, 'a.txt');
    expect(share).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  });

  it('rethrows an AbortError (the user dismissed the sheet) and does not download', async () => {
    set('canShare', () => true); set('share', vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await expect(saveBlob(blob, 'a.txt')).rejects.toMatchObject({ name: 'AbortError' });
    expect(click).not.toHaveBeenCalled();
  });

  it('falls back to a download when sharing is unavailable or fails', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    set('canShare', undefined);
    await saveBlob(blob, 'a.txt');
    expect(click).toHaveBeenCalledTimes(1);
    set('canShare', () => true); set('share', vi.fn(async () => { throw new Error('NotAllowedError'); }));
    await saveBlob(blob, 'a.txt');
    expect(click).toHaveBeenCalledTimes(2);
  });
});
