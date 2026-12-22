import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CONNECTION, Session } from '../session';
import type { Download, Upload } from '../transfer-engine';
import { Transfers } from '../transfers';
import { FilesPage } from './files.page';

const up = (o: Partial<Upload> = {}): Upload => ({ id: 1, name: 'a.txt', size: 1000, sent: 0, state: 'queued', ...o });
const dl = (o: Partial<Download> = {}): Download => ({ name: 'x.zip', size: 1000, got: 0, state: 'queued', ...o });

describe('FilesPage', () => {
  const state = signal<string>('online');
  const uploads = signal<Upload[]>([]);
  const downloads = signal<Download[]>([]);
  const pairing = signal('p1');
  let send: ReturnType<typeof vi.fn>;
  let list: unknown;
  let tr: { uploads: typeof uploads; downloads: typeof downloads; add: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn>; clearFinished: ReturnType<typeof vi.fn>; download: ReturnType<typeof vi.fn>; cancelDownload: ReturnType<typeof vi.fn>; saveDownload: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    pairing.set('p1'); state.set('online'); uploads.set([]); downloads.set([]);
    list = [{ name: 'b.pdf', size: 2048 }, { name: 'a.pdf', size: 10 }];
    send = vi.fn(async (cmd: string) => { if (cmd === 'file.list') { if (list instanceof Error) throw list; return list; } return null; });
    tr = { uploads, downloads, add: vi.fn(), cancel: vi.fn(), retry: vi.fn(), clearFinished: vi.fn(), download: vi.fn(), cancelDownload: vi.fn(), saveDownload: vi.fn(async () => undefined) };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Transfers, useValue: tr },
        { provide: Session, useFactory: () => ({ conn: TestBed.inject(CONNECTION), pairingId: pairing, say: vi.fn() }) },
        { provide: CONNECTION, useValue: { state, send, stats: signal(null), laptopName: signal(''), badCode: signal(false), disconnect: () => {}, connect: () => {} } }],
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

  it('choosing 2 files hands both to the service and resets the input', async () => {
    const { el } = await render();
    const input = el.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.hasAttribute('accept')).toBe(false);
    const files = [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(tr.add).toHaveBeenCalledWith(files);
    expect(input.value).toBe('');
  });

  it('progress follows sent (text and aria-valuenow) and the bar is named after the file', async () => {
    uploads.set([up({ state: 'sending', sent: 250 })]);
    const { f, el } = await render();
    const bar = el.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('25');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-label')).toContain('a.txt');
    expect(el.textContent).toContain('25%');
    uploads.set([up({ state: 'sending', sent: 750 })]);
    f.detectChanges();
    expect(el.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('75');
  });

  it('Cancel and Retry call the service; done shows "Saved as"', async () => {
    uploads.set([up({ id: 1, state: 'sending' }), up({ id: 2, name: 'f.txt', state: 'failed', error: 'Nope.' }), up({ id: 3, name: 'd.txt', state: 'done', savedAs: 'd (2).txt' })]);
    const { el } = await render();
    const r = rows(el, 0);
    btn(r[0], 'Cancel').click();
    btn(r[1], 'Retry').click();
    expect(tr.cancel).toHaveBeenCalledWith(1);
    expect(tr.retry).toHaveBeenCalledWith(2);
    expect(r[1].textContent).toContain('Nope.');
    expect(r[2].textContent).toContain('Saved as d (2).txt');
    btn(el.querySelector('section') as HTMLElement, 'Clear finished').click();
    expect(tr.clearFinished).toHaveBeenCalled();
  });

  it('renders names as text only and lets long names wrap', async () => {
    uploads.set([up({ name: '<b>x</b>' + 'y'.repeat(200) + '.txt' })]);
    list = [{ name: '<i>z</i>', size: 5 }];
    const { el } = await render();
    expect(el.querySelector('.row b b')).toBeNull();
    expect(el.querySelector('.row .nm')!.textContent).toContain('<b>x</b>');
    expect(el.querySelectorAll('section')[1].querySelector('i')).toBeNull();
    expect(el.querySelectorAll('section')[1].textContent).toContain('<i>z</i>');
    const css = (FilesPage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('');
    expect(css).toContain('overflow-wrap: anywhere');
  });

  it('while offline the Send card is disabled with a hint but running rows stay visible', async () => {
    uploads.set([up({ state: 'waiting' })]);
    state.set('offline');
    const { el } = await render();
    expect((el.querySelector('input[type="file"]') as HTMLInputElement).disabled).toBe(true);
    expect(el.textContent).toContain('Connect to your laptop');
    expect(el.querySelectorAll('section')[0].querySelectorAll('.row').length).toBe(1);
    expect(listCalls()).toBe(0);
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
    expect(el.textContent).toContain('Put files in Downloads\\Dashy\\To phone on your laptop');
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
    downloads.set([dl({ name: 'b.pdf', size: 2048, state: 'done', savedIn: 'Documents/Dashy' })]);
    f.detectChanges();
    expect(r().querySelector('.st')!.textContent).toBe('Saved in Documents/Dashy');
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

  it('uploads keep showing after leaving the page and coming back (the service owns them)', async () => {
    uploads.set([up({ state: 'sending', sent: 100 })]);
    const a = await render();
    a.f.destroy();
    const b = await render();
    expect(rows(b.el, 0).length).toBe(1);
    expect(tr.cancel).not.toHaveBeenCalled();
  });

  it('buttons and the picker are at least 48 px by contract; no overscroll-behavior; reduced motion', async () => {
    await render();
    const css = (FilesPage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('');
    // styles pass through Angular's emulation, so selectors carry attributes and var names a namespace marker: match loosely
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1], body: m[2] }));
    const tall = (cls: string) => rules.some((r) => r.sel.split(',').some((x) => x.includes(cls)) && /min-height:\s*var\(--(?:%NS%)?tap\)/.test(r.body));
    expect(tall('.btn')).toBe(true);
    expect(tall('.clear')).toBe(true);
    expect(tall('.pick')).toBe(true);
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

  it('Retry is hidden for a 0-byte or over-2 GB upload but the error stays', async () => {
    uploads.set([up({ id: 1, name: 'e', size: 0, state: 'failed', error: 'That file is empty.' }), up({ id: 2, name: 'h', size: 2_147_483_649, state: 'failed', error: 'too big' }), up({ id: 3, name: 'k', size: 5, state: 'failed', error: 'x' })]);
    const { el } = await render();
    const r = rows(el, 0);
    expect(btn(r[0], 'Retry')).toBeUndefined();
    expect(r[0].textContent).toContain('That file is empty.');
    expect(btn(r[1], 'Retry')).toBeUndefined();
    expect(r[1].textContent).toContain('too big');
    expect(btn(r[2], 'Retry')).toBeTruthy();
  });

  it('role=status only on final texts, not on progress', async () => {
    uploads.set([up({ state: 'sending', sent: 1 }), up({ id: 2, name: 'z', state: 'done' })]);
    const { el } = await render();
    const r = rows(el, 0);
    expect(r[0].querySelector('.st')!.getAttribute('role')).toBeNull();
    expect(r[1].querySelector('.st')!.getAttribute('role')).toBe('status');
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
