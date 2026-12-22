import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { CONNECTION, Session } from './session';
import { Transfers } from './transfers';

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
  const say = vi.fn();
  TestBed.configureTestingModule({ providers: [
    { provide: CONNECTION, useValue: { state, send, badCode: signal(false) } },
    { provide: Session, useValue: { paired, say } },
  ] });
  return { state, send, calls, paired, say, svc: () => TestBed.inject(Transfers) };
}

describe('Transfers', () => {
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
    s.state.set('reconnecting');
    const t = s.svc();
    t.add([file('a.txt', [1, 2, 3])]);
    await flush();
    expect(t.uploads()[0].state).toBe('waiting');
    expect(s.calls.length).toBe(0);
    s.state.set('online');
    TestBed.tick();
    await flush();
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

  it('downloads a laptop file and hands the blob to the saver', async () => {
    const s = setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const t = s.svc();
    t.download('x.txt', 5);
    await flush();
    expect(t.downloads()[0]).toMatchObject({ name: 'x.txt', state: 'done', got: 5 });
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
});
