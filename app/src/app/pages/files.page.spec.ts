import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import { fakeExtras, EXTRAS_PLUGIN } from '../native/extras';
import { FILES_PLUGIN, fakeFiles, type PhoneTransfer } from '../native/files';
import { ToPhone, type Download } from '../to-phone';
import { WATCH_PLUGIN } from '../watch';
import { fakePlugin } from '../watch.fake';
import { FilesPage } from './files.page';

const tx = (o: Partial<PhoneTransfer> = {}): PhoneTransfer => ({ id: 'a', dir: 'up', state: 'running', files: [{ name: 'a.txt', size: 1000 }], count: 1, total: 1000, done: 0, rate: null, left: null, ...o });
const dl = (o: Partial<Download> = {}): Download => ({ name: 'x.zip', size: 1000, got: 0, state: 'queued', ...o });

describe('FilesPage', () => {
  const state = signal<string>('online');
  const downloads = signal<Download[]>([]);
  const pairing = signal('p1');
  const features = signal<string[] | null>(['xfer']);
  let send: ReturnType<typeof vi.fn>;
  let say: ReturnType<typeof vi.fn>;
  let list: unknown;
  let free: number;
  let files: ReturnType<typeof fakeFiles> | null;
  let extras: ReturnType<typeof fakeExtras> | null;
  let watch: ReturnType<typeof fakePlugin>;
  let tr: { downloads: typeof downloads; clearFinished: ReturnType<typeof vi.fn>; download: ReturnType<typeof vi.fn>; cancelDownload: ReturnType<typeof vi.fn>; saveDownload: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    pairing.set('p1'); state.set('online'); downloads.set([]); features.set(['xfer']);
    list = [{ name: 'b.pdf', size: 2048 }, { name: 'a.pdf', size: 10 }];
    free = 90_194_313_216;
    files = fakeFiles(); extras = fakeExtras(); watch = fakePlugin(); say = vi.fn();
    send = vi.fn(async (cmd: string) => {
      if (cmd === 'file.list') { if (list instanceof Error) throw list; return list; }
      if (cmd === 'xfer.room') return { drive: 'C:', folder: 'Downloads\\Rabtix', free };
      return null;
    });
    tr = { downloads, clearFinished: vi.fn(), download: vi.fn(), cancelDownload: vi.fn(), saveDownload: vi.fn(async () => undefined) };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ToPhone, useValue: tr },
        { provide: FILES_PLUGIN, useFactory: () => files }, { provide: EXTRAS_PLUGIN, useFactory: () => extras }, { provide: WATCH_PLUGIN, useFactory: () => watch },
        { provide: Session, useFactory: () => ({ conn: TestBed.inject(CONNECTION), pairingId: pairing, say, laptopName: () => 'LAPTOP' }) },
        { provide: CONNECTION, useValue: { state, send, features, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render() {
    const f = TestBed.createComponent(FilesPage);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const listCalls = () => send.mock.calls.filter((c) => c[0] === 'file.list').length;
  const rows = (el: HTMLElement, n: number) => [...el.querySelectorAll('section')[n].querySelectorAll('.row')] as HTMLElement[];
  const btn = (r: HTMLElement, t: string) => [...r.querySelectorAll('button')].find((b) => b.textContent!.trim() === t) as HTMLButtonElement;

  const click = async (el: HTMLElement, text: string) => {
    ([...el.querySelectorAll('button')].find((x) => x.textContent!.trim() === text) as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
  };

  it('says where the files go, asks for notifications once and sends what was picked', async () => {
    const { el } = await render();
    expect(el.textContent).toContain('They go to C: drive, Downloads\\Rabtix, 84.0 GB free on LAPTOP.');
    files!.picked = [{ ref: 'r1', name: 'a', size: 1 }, { ref: 'r2', name: 'b', size: 2 }];
    await click(el, 'Choose files');
    await click(el, 'Choose files');
    expect(files!.of('send')).toEqual([{ refs: ['r1', 'r2'] }, { refs: ['r1', 'r2'] }]);
    expect(watch.askNotifications).toHaveBeenCalledTimes(1);
  });

  it('files that do not fit are said at once and nothing is sent; a cancelled picker does nothing', async () => {
    const { el } = await render();
    await click(el, 'Choose files');
    files!.picked = [{ ref: 'r', name: 'big', size: free }];
    await click(el, 'Choose files');
    expect(files!.of('send')).toEqual([]);
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith("Your laptop doesn't have enough free space for that.", true);
  });

  it('a scan is sent; a cancelled one is not', async () => {
    const { el } = await render();
    await click(el, 'Scan a document');
    extras!.scanned = { file: { ref: 's', name: 'Scan.pdf', size: 5, pages: 2 } };
    await click(el, 'Scan a document');
    expect(files!.of('send')).toEqual([{ refs: ['s'] }]);
  });

  it('every state has its words; running shows percent, speed and time', async () => {
    const { f, el } = await render();
    const words: [Partial<PhoneTransfer>, string][] = [
      [{ state: 'connecting' }, 'Connecting to LAPTOP…'], [{ state: 'asking' }, 'Waiting for a yes on LAPTOP…'], [{ state: 'asking', dir: 'down' }, 'Waiting for your answer…'],
      [{ state: 'running' }, 'Sending…'], [{ state: 'running', dir: 'down' }, 'Receiving…'], [{ state: 'waiting' }, 'Waiting for Wi-Fi…'],
      [{ state: 'done' }, 'Sent to LAPTOP'], [{ state: 'done', dir: 'down', where: 'Download/Rabtix' }, 'Saved in Download/Rabtix'], [{ state: 'declined' }, 'LAPTOP said no.'],
      [{ state: 'cancelled' }, 'Cancelled'], [{ state: 'expired' }, 'No answer in time.'], [{ state: 'failed', error: 'Nope.' }, 'Nope.'], [{ state: 'failed' }, 'That did not work.'],
    ];
    for (const [o, text] of words) {
      files!.emit({ transfers: [tx(o)] });
      f.detectChanges();
      expect(rows(el, 0)[0].querySelector('.st')!.textContent).toBe(text);
    }
    files!.emit({ transfers: [tx({ total: 100, done: 42, rate: 18 * 1048576, left: 120, files: [{ name: '<b>x</b>', size: 100 }] })] });
    f.detectChanges();
    expect(el.textContent).toContain('42% · 18.0 MB/s · 2 min left');
    expect(el.querySelector('.row .nm')!.textContent).toBe('<b>x</b>');
    await click(el, 'Cancel');
    expect(files!.of('cancel')).toEqual([{ id: 'a' }]);
  });

  it('asks the free space again after a transfer ends, and Clear finished clears', async () => {
    const { f, el } = await render();
    const asked = () => send.mock.calls.filter((c) => c[0] === 'xfer.room').length;
    const n = asked();
    files!.emit({ transfers: [tx({ state: 'done' })] });
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(n + 1);
    await click(el, 'Clear finished');
    expect(files!.of('clear').length).toBe(1);
  });

  it('an old laptop only says update; offline disables; a browser says where files work', async () => {
    features.set([]);
    const a = await render();
    const card = a.el.querySelector('section')!;
    expect(card.textContent).toContain('Update Rabtix on your laptop to send files.');
    expect(card.querySelector('button')).toBeNull();
    expect(a.el.querySelectorAll('section').length).toBe(2); // To phone keeps working
    a.f.destroy();
    features.set(['xfer']); state.set('offline');
    const b = await render();
    expect((b.el.querySelector('section button') as HTMLButtonElement).disabled).toBe(true);
    expect(b.el.textContent).toContain('Connect to your laptop');
    expect(listCalls()).toBe(1);
  });

  it('with no plugins (a browser) nothing breaks', async () => {
    files = null; extras = null;
    const { el } = await render();
    expect(el.querySelector('section')!.textContent).toContain('Files work in the Rabtix app on your phone.');
    expect(el.querySelector('section')!.querySelector('button')).toBeNull();
  });

  it('renders laptop names as text only and lets long names wrap', async () => {
    list = [{ name: '<i>z</i>', size: 5 }];
    const { el } = await render();
    expect(el.querySelectorAll('section')[1].querySelector('i')).toBeNull();
    expect(el.querySelectorAll('section')[1].textContent).toContain('<i>z</i>');
    const css = (FilesPage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('');
    expect(css).toContain('overflow-wrap: anywhere');
  });

  it('lists the laptop files in the order sent, with sizes', async () => {
    const { el } = await render();
    const r = rows(el, 1);
    expect(r.map((x) => x.querySelector('.nm')!.textContent)).toEqual(['b.pdf', 'a.pdf']);
    expect(r[0].textContent).toContain('2.0 KB');
    expect(r[1].textContent).toContain('10 B');
  });

  it('polls every 5 s while online, never overlaps, and stops on destroy', async () => {
    let release!: () => void;
    send.mockImplementation((cmd: string) => cmd === 'file.list' ? new Promise((r) => { release = () => r([]); }) : Promise.resolve(null));
    const { f } = await render();
    expect(listCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(15000);
    expect(listCalls()).toBe(1); // the first is still in flight
    release();
    await vi.advanceTimersByTimeAsync(0);
    send.mockImplementation(async () => []);
    await vi.advanceTimersByTimeAsync(5000);
    expect(listCalls()).toBe(2);
    f.destroy();
    await vi.advanceTimersByTimeAsync(20000);
    expect(listCalls()).toBe(2);
  });

  it('stops polling when offline or hidden, resumes when back', async () => {
    const { f } = await render();
    const n = listCalls();
    state.set('offline'); f.detectChanges();
    await vi.advanceTimersByTimeAsync(20000);
    expect(listCalls()).toBe(n);
    state.set('online'); f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(listCalls()).toBe(n + 1);
    const vs = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(20000);
    expect(listCalls()).toBe(n + 1);
    vs.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(listCalls()).toBe(n + 2);
    vs.mockRestore();
  });

  it('a failed poll keeps the old list and shows no toast', async () => {
    const { f, el } = await render();
    list = new Error('timeout');
    await vi.advanceTimersByTimeAsync(5000);
    f.detectChanges();
    expect(rows(el, 1).length).toBe(2);
  });

  it('the first failed poll hides the card until a poll succeeds', async () => {
    list = new Error('Unknown command');
    const { f, el } = await render();
    expect(el.querySelectorAll('section').length).toBe(1);
    list = [{ name: 'k.txt', size: 1 }];
    await vi.advanceTimersByTimeAsync(5000);
    f.detectChanges();
    expect(el.querySelectorAll('section').length).toBe(2);
    expect(rows(el, 1).length).toBe(1);
  });

  it('an empty list shows the hint', async () => {
    list = [];
    const { el } = await render();
    expect(el.textContent).toContain('Put files in Downloads\\Rabtix\\To phone on your laptop');
  });

  it('Save starts a download; while it runs there is no second Save, only Cancel', async () => {
    const { f, el } = await render();
    btn(rows(el, 1)[0], 'Save').click();
    expect(tr.download).toHaveBeenCalledWith('b.pdf', 2048);
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'reading', got: 1024 })]);
    f.detectChanges();
    const r = rows(el, 1)[0];
    expect(btn(r, 'Save')).toBeUndefined();
    expect(r.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('50');
    btn(r, 'Cancel').click();
    expect(tr.cancelDownload).toHaveBeenCalledWith('b.pdf');
    expect(tr.download).toHaveBeenCalledTimes(1);
  });

  it('queued shows Waiting… and Cancel; ready shows Save (a fresh tap calls saveDownload) and Dismiss', async () => {
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'queued' })]);
    const { f, el } = await render();
    expect(rows(el, 1)[0].textContent).toContain('Waiting…');
    expect(btn(rows(el, 1)[0], 'Cancel')).toBeTruthy();
    downloads.set([dl({ name: 'b.pdf', size: 2048, got: 2048, state: 'ready' })]);
    f.detectChanges();
    btn(rows(el, 1)[0], 'Save').click();
    expect(tr.saveDownload).toHaveBeenCalledWith('b.pdf');
    btn(rows(el, 1)[0], 'Dismiss').click();
    expect(tr.cancelDownload).toHaveBeenCalledWith('b.pdf');
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'done' })]);
    f.detectChanges();
    expect(rows(el, 1)[0].textContent).toContain('Saved');
  });

  it('saving shows Saving… with only Cancel; done says where the file went', async () => {
    downloads.set([dl({ name: 'b.pdf', size: 2048, got: 2048, state: 'saving' })]);
    const { f, el } = await render();
    const r = () => rows(el, 1)[0];
    expect(r().textContent).toContain('Saving…');
    expect([...r().querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Cancel']);
    btn(r(), 'Cancel').click();
    expect(tr.cancelDownload).toHaveBeenCalledWith('b.pdf');
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'done', savedIn: 'Documents/Rabtix' })]);
    f.detectChanges();
    expect(r().querySelector('.st')!.textContent).toBe('Saved in Documents/Rabtix');
  });

  it('a failed download shows the message and Retry', async () => {
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'failed', error: 'That file changed while saving it.' })]);
    const { el } = await render();
    const r = rows(el, 1)[0];
    expect(r.textContent).toContain('That file changed while saving it.');
    btn(r, 'Retry').click();
    expect(tr.download).toHaveBeenCalledWith('b.pdf', 2048);
  });

  it('files over 200 MB have Save disabled with the reason', async () => {
    list = [{ name: 'big.iso', size: 209_715_201 }, { name: 'ok.iso', size: 209_715_200 }];
    const { el } = await render();
    const r = rows(el, 1);
    expect(btn(r[0], 'Save').disabled).toBe(true);
    expect(r[0].textContent).toContain('Too big to save on the phone (200 MB limit).');
    expect(btn(r[1], 'Save').disabled).toBe(false);
    btn(r[0], 'Save').click();
    expect(tr.download).not.toHaveBeenCalled();
  });

  it('buttons and the picker are at least 48 px by contract; no overscroll-behavior; reduced motion', async () => {
    await render();
    const css = (FilesPage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('');
    // styles pass through Angular's emulation, so selectors carry attributes and var names a namespace marker: match loosely
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1], body: m[2] }));
    const tall = (cls: string) => rules.some((r) => r.sel.split(',').some((x) => x.includes(cls)) && /min-height:\s*var\(--(?:%NS%)?tap\)/.test(r.body));
    expect(tall('.btn')).toBe(true);
    expect(tall('.clear')).toBe(true);
    expect(css).not.toContain('overscroll-behavior');
    expect(css).toContain('prefers-reduced-motion');
    expect(css.length).toBeLessThan(8000);
  });

  it('a done download shows "Saved" and no button', async () => {
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'done' })]);
    const { el } = await render();
    expect(rows(el, 1)[0].querySelectorAll('button').length).toBe(0);
  });

  it('a cancelled download offers "Download again" only while the file is listed', async () => {
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'cancelled' }), dl({ name: 'gone.pdf', state: 'cancelled' })]);
    const { el } = await render();
    const r = rows(el, 1);
    btn(r[0], 'Download again').click();
    expect(tr.download).toHaveBeenCalledWith('b.pdf', 2048);
    const gone = r.find((x) => x.textContent!.includes('gone.pdf'))!;
    expect(gone.querySelectorAll('button').length).toBe(0);
  });

  it('orphan rows: ready keeps Save + Dismiss, running keeps Cancel, finished ones have no buttons', async () => {
    list = [];
    downloads.set([dl({ name: 'r.bin', state: 'ready' }), dl({ name: 'q.bin', state: 'queued' }), dl({ name: 'd.bin', state: 'done' }), dl({ name: 'f.bin', state: 'failed', error: 'Oops.' }), dl({ name: 'c.bin', state: 'cancelled' })]);
    const { el } = await render();
    const by = (n: string) => rows(el, 1).find((x) => x.textContent!.includes(n))!;
    expect([...by('r.bin').querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Save', 'Dismiss']);
    expect([...by('q.bin').querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(['Cancel']);
    for (const n of ['d.bin', 'f.bin', 'c.bin']) expect(by(n).querySelectorAll('button').length).toBe(0);
    expect(by('f.bin').textContent).toContain('Oops.');
  });

  it('a poll resolving after destroy or after going offline is discarded', async () => {
    let release!: (v: unknown) => void;
    send.mockImplementation(() => new Promise((r) => { release = r; }));
    const a = await render();
    a.f.destroy();
    release([{ name: 'late.txt', size: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.el.textContent).not.toContain('late.txt');
    const b = await render();
    state.set('offline'); b.f.detectChanges();
    release([{ name: 'late2.txt', size: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    b.f.detectChanges();
    expect(b.el.textContent).not.toContain('late2.txt');
  });

  it('refreshes at once after offline -> online even if the old poll is still in flight', async () => {
    send.mockImplementation(() => new Promise(() => undefined));
    const { f } = await render();
    expect(listCalls()).toBe(1);
    state.set('offline'); f.detectChanges();
    state.set('online'); f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    expect(listCalls()).toBe(2);
  });

  it('accepts the {files: [...]} shape; null or a non-list counts as a failed poll', async () => {
    list = { files: [{ name: 'w.txt', size: 3 }] };
    const a = await render();
    expect(rows(a.el, 1).length).toBe(1);
    a.f.destroy();
    list = null;
    const b = await render();
    expect(b.el.querySelectorAll('section').length).toBe(1); // hidden like an old agent
    list = { nope: 1 };
    const c = await render();
    expect(c.el.querySelectorAll('section').length).toBe(1);
  });

  it('a list that repeats a name keeps the first entry', async () => {
    list = [{ name: 'dup', size: 1 }, { name: 'dup', size: 2 }, { name: 'o', size: 3 }];
    const { el } = await render();
    const r = rows(el, 1);
    expect(r.length).toBe(2);
    expect(r[0].textContent).toContain('1 B');
  });

  it('the list is cleared when the pairing changes', async () => {
    const { f, el } = await render();
    expect(rows(el, 1).length).toBe(2);
    send.mockImplementation(() => new Promise(() => undefined));
    pairing.set('other');
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    f.detectChanges();
    expect(rows(el, 1).length).toBe(0);
  });
});
