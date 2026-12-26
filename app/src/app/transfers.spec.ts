import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Connection } from './connection';
import { EXTRAS_PLUGIN, fakeExtras } from './native/extras';
import { FILES_PLUGIN, fakeFiles, type PhoneOffer } from './native/files';
import { OfferSheet } from './offer-sheet';
import { SentCard } from './sent-card';
import { openOnLaptop, webLink } from './send-link';
import { CONNECTION, Session } from './session';
import { CONNECT_WAIT, ShareSheet } from './share-sheet';
import { Transfers } from './transfers';
import { WATCH_PLUGIN } from './watch';
import { fakePlugin } from './watch.fake';

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const offer = (o: Partial<PhoneOffer> = {}): PhoneOffer => ({ offerId: 'o1', count: 2, total: 30, files: [{ name: '<b>a</b>', size: 10 }, { name: 'b', size: 20 }], secondsLeft: 100, enough: true, ...o });

function setup(paired = true) {
  const files = fakeFiles(), extras = fakeExtras();
  const conn = {
    state: signal('online'), features: signal<string[] | null>(['xfer', 'link']), sent: signal<unknown[]>([]),
    send: vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> => (cmd === 'sent.get' ? { text: '<i>hi</i>' } : {})), retryNow: vi.fn(),
  };
  const say = vi.fn();
  const session = { conn, say, paired: signal(paired), pairingId: signal('p1'), laptopName: () => 'LAPTOP', run: async (c: string, a?: unknown) => {
    try { return { ok: true, data: await conn.send(c, a) }; } catch (e) { say((e as Error).message, true); return { ok: false }; }
  } };
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'files', children: [] }, { path: 'clipboard', children: [] }]),
    { provide: Session, useValue: session }, { provide: FILES_PLUGIN, useValue: files }, { provide: EXTRAS_PLUGIN, useValue: extras }, { provide: WATCH_PLUGIN, useValue: fakePlugin() },
  ] });
  return { files, extras, conn, say, session };
}

async function render<T>(c: new () => T) {
  const f = TestBed.createComponent(c);
  const paint = async () => { await flush(); TestBed.tick(); f.detectChanges(); await flush(); f.detectChanges(); };
  await paint();
  const el = f.nativeElement as HTMLElement;
  const btn = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === t) as HTMLButtonElement | undefined;
  return { el, btn, paint };
}

afterEach(() => vi.useRealTimers());
beforeEach(() => localStorage.clear());

describe('offer sheet', () => {
  it('shows names as text, answers once, and goes away when the offer ends', async () => {
    const t = setup();
    const v = await render(OfferSheet);
    expect(v.el.querySelector('[role=dialog]')).toBeNull();
    t.files.emit({ offers: [offer({ count: 5 })] });
    await v.paint();
    expect(v.el.textContent).toContain('<b>a</b>');
    expect(v.el.textContent).toContain('and 3 more');
    expect(v.el.textContent).toContain('100 s left');
    v.btn('Receive')!.click();
    v.btn('Receive')!.click();
    await v.paint();
    v.btn('Receive')!.click();
    expect(t.files.of('answer')).toEqual([{ offerId: 'o1', accept: true }]);
    t.files.emit({ offers: [] });
    await v.paint();
    expect(v.el.querySelector('[role=dialog]')).toBeNull();
  });

  it('with not enough room there is only an explanation', async () => {
    const t = setup();
    const v = await render(OfferSheet);
    t.files.emit({ offers: [offer({ enough: false })] });
    await v.paint();
    expect(v.el.textContent).toContain('enough free space');
    expect(v.btn('Receive')).toBeUndefined();
  });

  it('closing is no answer: the offer is put aside', async () => {
    const t = setup();
    const v = await render(OfferSheet);
    t.files.emit({ offers: [offer()] });
    await v.paint();
    (v.el.querySelector('.backdrop') as HTMLElement).click();
    await v.paint();
    expect(t.files.of('answer')).toEqual([]);
    expect(TestBed.inject(Transfers).waiting().length).toBe(1);
  });
});

describe('share sheet', () => {
  it('files go straight away and the Files page shows, twice in a row', async () => {
    const t = setup();
    const v = await render(ShareSheet);
    for (const ref of ['r1', 'r2']) {
      t.extras.share({ kind: 'files', files: [{ ref, name: ref, size: 1 }] });
      await v.paint();
    }
    expect(t.files.of('send')).toEqual([{ refs: ['r1'] }, { refs: ['r2'] }]);
    expect(TestBed.inject(Router).url).toBe('/files');
  });

  it('a tapped "Text from" notification shows the Copy page, and sends nothing', async () => {
    const t = setup();
    const v = await render(ShareSheet);
    t.extras.share({ kind: 'sent' });
    await v.paint();
    expect(TestBed.inject(Router).url).toBe('/clipboard');
    expect(v.el.querySelector('[role=dialog]')).toBeNull();
    expect(t.conn.send).not.toHaveBeenCalled();
    expect(t.files.of('send')).toEqual([]);
  });

  it('waits for the laptop longer than it takes to open a link', async () => {
    const run = vi.fn(async () => ({ ok: true }));
    await openOnLaptop({ conn: { features: () => null }, run, say() {}, laptopName: () => 'L' } as unknown as Session, 'https://a.com');
    expect(run).toHaveBeenCalledWith('link.open', { url: 'https://a.com/' }, 15_000);
  });

  it('text goes to the clipboard once', async () => {
    const t = setup();
    const v = await render(ShareSheet);
    t.extras.share({ kind: 'text', text: 'hi' });
    await v.paint();
    expect(t.conn.send.mock.calls).toEqual([['clip.send', { kind: 'text', text: 'hi' }]]);
    expect(t.say).toHaveBeenCalledWith("On your laptop's clipboard.");
  });

  it('a link offers both; javascript: never gets an Open button', async () => {
    const t = setup();
    const v = await render(ShareSheet);
    t.extras.share({ kind: 'link', url: 'https://example.com/x' });
    await v.paint();
    expect(v.btn('Copy to laptop')).toBeTruthy();
    v.btn('Open on laptop')!.click();
    await v.paint();
    expect(t.conn.send).toHaveBeenCalledWith('link.open', { url: 'https://example.com/x' });
    t.extras.share({ kind: 'link', url: 'javascript:alert(1)' });
    await v.paint();
    expect(v.btn('Open on laptop')).toBeUndefined();
    expect(t.conn.send).toHaveBeenLastCalledWith('clip.send', { kind: 'text', text: 'javascript:alert(1)' });
  });

  it('waits for the connection, offers Try again after 15 s and keeps what was shared', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.conn.state.set('connecting');
    const v = await render(ShareSheet);
    t.extras.share({ kind: 'text', text: 'hi' });
    await v.paint();
    expect(v.el.textContent).toContain('Connecting to LAPTOP…');
    expect(v.btn('Try again')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(CONNECT_WAIT);
    await v.paint();
    v.btn('Try again')!.click();
    expect(t.conn.retryNow).toHaveBeenCalled();
    t.conn.state.set('online');
    await v.paint();
    expect(t.conn.send).toHaveBeenCalledWith('clip.send', { kind: 'text', text: 'hi' });
  });

  it('before pairing it is kept until paired, even when closed', async () => {
    const t = setup(false);
    t.extras.share({ kind: 'text', text: 'early' });
    const v = await render(ShareSheet);
    expect(v.el.textContent).toContain('Pair with your laptop first.');
    (v.el.querySelector('.backdrop') as HTMLElement).click();
    await v.paint();
    expect(t.conn.send).not.toHaveBeenCalled();
    t.session.paired.set(true);
    await v.paint();
    expect(t.conn.send).toHaveBeenCalledWith('clip.send', { kind: 'text', text: 'early' });
  });
});

describe('from the laptop', () => {
  it('Open shows the whole address; text is fetched and copied; both are marked seen once', async () => {
    const t = setup();
    t.conn.sent.set([{ id: 'l', kind: 'link', url: 'https://example.com/a/b?c=1' }, { id: 't', kind: 'text' }]);
    const v = await render(SentCard);
    expect(v.el.textContent).toContain('https://example.com/a/b?c=1');
    expect(v.el.textContent).toContain('<i>hi</i>');
    v.btn('Open')!.click();
    v.btn('Copy')!.click();
    await v.paint();
    expect(t.extras.of('openLink')).toEqual([{ url: 'https://example.com/a/b?c=1' }]);
    expect(t.extras.of('copy')).toEqual([{ text: '<i>hi</i>' }]);
    expect(t.extras.of('sentSeen')).toEqual([{ id: 'l' }, { id: 't' }]);
  });
});

describe('pairing and the file service', () => {
  it('is told about the pairing, forgets on re-pairing, unpairing and a refused code, and gets offers as written', async () => {
    const files = fakeFiles();
    const socks: { onmessage?: (e: { data: string }) => void; send(): void; close(): void }[] = [];
    const conn = new Connection(() => { const s = { send() {}, close() {} }; socks.push(s); return s as unknown as WebSocket; });
    localStorage.setItem('pairing', '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: conn }, { provide: FILES_PLUGIN, useValue: files }, { provide: WATCH_PLUGIN, useValue: null }] });
    const s = TestBed.inject(Session);
    const raw = '{"type":"offerEnd","offerId":"o1"}';
    socks[0].onmessage!({ data: raw });
    s.pairWith({ url: 'ws://1.2.3.5:8787', id: '0123456789ab', key: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' });
    conn.badCode.set(true);
    TestBed.tick();
    await flush();
    expect(files.calls.map((c: [string, unknown?]) => c[0])).toEqual(['setPairing', 'pushed', 'clearPairing', 'setPairing', 'clearPairing']);
    expect(files.of('pushed')).toEqual([{ message: raw }]);
    conn.disconnect();
  });

  it('a notification stays while the app is out of view, and goes once the page is seen', async () => {
    const t = setup();
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const v = await render(SentCard);
    t.conn.sent.set([{ id: 'l', kind: 'link', url: 'https://a.com/' }]);
    await v.paint();
    expect(t.extras.of('sentSeen')).toEqual([]);
    seen.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await v.paint();
    expect(t.extras.of('sentSeen')).toEqual([{ id: 'l' }]);
    seen.mockRestore();
  });

  it('keeps sent items once, and only web links', () => {
    const socks: { onmessage?: (e: { data: string }) => void; send(): void; close(): void }[] = [];
    const conn = new Connection(() => { const s = { send() {}, close() {} }; socks.push(s); return s as unknown as WebSocket; });
    conn.connect({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    const push = (o: object) => socks[0].onmessage!({ data: JSON.stringify({ type: 'sent', ...o }) });
    const id = 'a'.repeat(24);
    push({ id, kind: 'link', url: 'javascript:alert(1)' });
    expect(conn.sent()).toEqual([]);
    push({ id, kind: 'link', url: 'https://example.com' });
    push({ id, kind: 'text' });
    expect(conn.sent()).toEqual([{ id, kind: 'link', url: 'https://example.com/' }]);
    conn.disconnect();
    expect(conn.sent()).toEqual([]);
  });

  it('webLink takes http and https only, without names or passwords', () => {
    expect(webLink(' https://Example.com ')).toBe('https://example.com/');
    for (const bad of ['javascript:alert(1)', 'file:///x', 'https://u:p@x.com', 'two words', 'https://a b', `https://x.com/${'a'.repeat(2000)}`, 5]) expect(webLink(bad)).toBeNull();
  });
});
