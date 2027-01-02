// What the laptop's window can see and do. The HTTP side, and who may call it, is in server.ts.
import { randomBytes } from 'node:crypto';
import type { Keyring } from '../phones.ts';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Alerts } from '../alerts.ts';
import type { AwayStatus } from '../away/client.ts';
import { isBrowserId } from '../browsers.ts';
import type { Reading } from '../collect.ts';
import type { Config } from '../config.ts';
import type { History } from '../history.ts';
import type { MediaSource } from '../mediaHub.ts';
import { pairingPayload } from '../network.ts';
import type { AlertSettings } from '../protocol.ts';
import type { Startup, StartupState } from '../startup.ts';
import type { YouTube } from '../youtube.ts';
import type { Received, ReceivedFile } from './files.ts';
import { parseWebLink } from '../links.ts';
import { readLook, type Look, type Photo } from '../look.ts';
import type { Outbox } from '../outbox.ts';
import type { PhoneLink, RingState } from '../phoneLink.ts';
import type { Copy, createRecentCopies } from '../recentCopies.ts';
import { fileSource, MAX_FILES, type FileStore, type UiRoom, type UiTransfer, type Xfer } from '../xfer.ts';
import { stamp } from '../log.ts';

export type UiState = {
  closeWindow?: true; // another window has taken over, or Rabtix is quitting
  version: string; name: string;
  phones: number; // with Rabtix open
  background: number; // connected while Rabtix is not open: what counts when phones is 0
  phoneName?: string; // the one phone's own name; left out when unknown or not just one
  reading: Omit<Reading, 't'> | null;
  temps: { t: number; cpu: number | null }[]; // 24 h of processor temperature
  playing: { title: string; artist: string; status: string } | null; // status: 'playing' or 'paused'
  files: ReceivedFile[]; // newest first, max 100; open:false = folder only
  settings: { startup: StartupState | null; alerts: AlertSettings; browser: string | null; browsers: { id: string; name: string }[] };
  transfers: UiTransfer[]; // newest first, max 20
  room: UiRoom | null; // null: the folder isn't there
  can: { files: boolean; link: boolean; ring: boolean; why: { files?: string; link?: string; ring?: string } };
  ring: RingState;
  clips: { on: boolean; items: { id: string; at: number; kind: 'text' | 'image'; text?: string; preview?: string; link?: boolean }[] };
  look: Look; widget: boolean; folderChanged: boolean; // folderChanged: not the usual folder
  away: { on: boolean; ask: boolean; status: AwayStatus; asking: { id: string; name: string } | null };
};

export type UiApiDeps = {
  version: string; name: string; ip: string;
  config: Config; save(c: Config): void; // save throws when it couldn't
  keys: Keyring;
  rekey(): void; // cut everyone off: the keys have just been replaced
  phones(): number;
  phoneName?(): string;
  reading(): Reading | null;
  history: Pick<History, 'get'>;
  media: Pick<MediaSource, 'read'>;
  files: Received;
  startup?: Startup;
  alerts: Pick<Alerts, 'get' | 'set'>;
  youtube: Pick<YouTube, 'browsers' | 'setBrowser'>;
  logFile: string;
  show(): void;
  window?: { seen(id: string): boolean; bye(id: string): void };
  quit(): void;
  xfer: Pick<Xfer, 'list' | 'offerOut' | 'answer' | 'cancel' | 'clear' | 'busyIn'>;
  link: Pick<PhoneLink, 'count' | 'background' | 'sendLink' | 'sendText' | 'ring' | 'ringState'>;
  outbox: Outbox;
  picker: { files(): Promise<string[]>; folder(start: string): Promise<string | null> };
  store: Pick<FileStore, 'room' | 'setDir'>;
  usualDir: string; // Downloads\Rabtix, used until another folder is picked
  copies: ReturnType<typeof createRecentCopies>;
  photo: Photo;
  widget(): void; // the widget was turned on or off
  away: {
    status(): AwayStatus; set(change: { on?: boolean; ask?: boolean }): void;
    asking(): { id: string; name: string } | null; answer(id: string, allow: boolean): void;
  };
  now?: () => number;
};

const STALE = 2 * 60_000; // an older reading says nothing about now
const PLAYING_FRESH = 5000, PLAYING_EVERY = 900, STARTUP_EVERY = 30_000;
const WATCHED = 3000, SHOWN_TEXT = 300;
const NOBODY = 'Open Rabtix on your phone, or turn on Stay connected in the background in its Settings.';
const OLD = 'Update Rabtix on your phone first.';
const BUSY = 'Wait until the files have arrived, then change the folder.';

export type UiApi = ReturnType<typeof createUiApi>;

export function createUiApi(d: UiApiDeps) {
  const now = d.now ?? Date.now;

  // Both are slow to ask for, so the window gets the last answer while a new one is fetched. Nothing is
  // asked for unless the window is asking.
  let playing: UiState['playing'] = null, playingAt = -Infinity, askedPlaying = -Infinity, readingPlaying = false;
  const readPlaying = () => {
    if (readingPlaying || now() - askedPlaying < PLAYING_EVERY) return;
    readingPlaying = true;
    askedPlaying = now();
    void d.media.read().catch(() => null).then((t) => {
      playing = t ? { title: t.title, artist: t.artist, status: t.playing ? 'playing' : 'paused' } : null;
      playingAt = now();
      readingPlaying = false;
    });
  };
  let startup: StartupState | null = null, askedStartup = -Infinity, changes = 0;
  const readStartup = () => {
    if (!d.startup || now() - askedStartup < STARTUP_EVERY) return;
    askedStartup = now();
    const before = changes;
    void d.startup.get().then((s) => { if (before === changes) startup = s; }, () => {});
  };

  const code = async () => {
    const payload = pairingPayload(d.ip, d.config.port, d.config.pairSecret);
    return { svg: await QRCode.toString(payload, { type: 'svg', margin: 2, color: { dark: '#04100c', light: '#ffffff' } }), code: payload };
  };

  const can = (): UiState['can'] => {
    const why: UiState['can']['why'] = {};
    const files = d.link.count('xfer'), link = d.link.count('sent'), ring = d.link.count('ring');
    const nobody = files.phones + files.watchers === 0;
    if (!files.able) why.files = nobody ? NOBODY : OLD;
    if (!link.able) why.link = nobody ? NOBODY : OLD;
    if (!ring.able) why.ring = nobody ? "Your phone isn't on this Wi-Fi right now." : ring.watchers ? OLD : "On the phone, turn on Stay connected in the background in Settings.";
    return { files: !why.files, link: !why.link, ring: !why.ring, why };
  };
  const must = (what: 'files' | 'link' | 'ring') => { const c = can(); if (!c[what]) throw new Error(c.why[what]); };
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const on = (v: unknown): boolean => { if (typeof v !== 'boolean') throw new Error("That request isn't valid."); return v; };
  // Saves a changed setting; a save that fails leaves it as it was.
  const keep = (part: Partial<Config>) => {
    const was = { ...d.config };
    Object.assign(d.config, part);
    try { d.save(d.config); } catch {
      for (const k of Object.keys(part) as (keyof Config)[]) if (was[k] === undefined) delete d.config[k]; else (d.config as Record<string, unknown>)[k] = was[k];
      throw new Error("Couldn't save that setting.");
    }
  };

  const look = (): Look => {
    const l = readLook(d.config.look);
    return { ...l, photo: d.photo.has() ? l.photo : null };
  };
  const room = () => d.store.room().catch(() => null);
  const notBusy = () => { if (d.xfer.busyIn()) throw new Error(BUSY); };
  const useFolder = async (dir: string | undefined) => {
    keep({ receivedDir: dir });
    await d.store.setDir(dir ?? d.usualDir, dir === undefined);
    return room();
  };
  const clipView = (c: Copy): UiState['clips']['items'][number] => (c.kind === 'text'
    ? { id: c.id, at: c.at, kind: c.kind, text: c.text.slice(0, SHOWN_TEXT), link: parseWebLink(c.text.trim()) !== null }
    : { id: c.id, at: c.at, kind: c.kind, preview: c.preview });
  let askedAt = -Infinity;

  const actions: Record<string, (body: Record<string, unknown>) => unknown> = {
    '/api/send/pick': async () => {
      must('files');
      const paths = await d.picker.files();
      if (!paths.length) return { cancelled: true };
      if (paths.length > MAX_FILES) throw new Error('Rabtix can send up to 100 files at once.');
      return d.xfer.offerOut(await Promise.all(paths.map(fileSource)));
    },
    '/api/send/drop': async (b) => { must('files'); return { drop: await d.outbox.start(b.files) }; },
    '/api/send/drop/done': async (b) => d.xfer.offerOut(await d.outbox.take(b.drop)),
    '/api/send/drop/cancel': (b) => d.outbox.cancel(b.drop),
    '/api/transfers/answer': (b) => d.xfer.answer(str(b.id), on(b.accept)),
    '/api/transfers/cancel': (b) => d.xfer.cancel(str(b.id)),
    '/api/transfers/clear': () => d.xfer.clear(),
    '/api/link': (b) => { must('link'); d.link.sendLink(b.url); },
    '/api/ring': (b) => { if (on(b.on)) must('ring'); d.link.ring(b.on as boolean); },
    '/api/clips/on': (b) => { keep({ recentCopies: on(b.on) }); d.copies.set(b.on as boolean); },
    '/api/clips/send': (b) => {
      const c = d.copies.get(str(b.id));
      if (!c) throw new Error("That copy isn't there any more.");
      if (c.kind === 'text') { must('link'); d.link.sendText(c.text); return; }
      must('files');
      d.xfer.offerOut([{ name: 'Copied picture.png', size: c.png.length, read: async (at, length) => c.png.subarray(at, at + length), close: async () => {} }]);
    },
    '/api/clips/copy': (b) => d.copies.copy(str(b.id)),
    '/api/clips/remove': (b) => d.copies.remove(str(b.id)),
    '/api/clips/clear': () => d.copies.clear(),
    '/api/folder/pick': async () => {
      notBusy();
      const dir = await d.picker.folder(d.config.receivedDir ?? d.usualDir);
      if (dir === null) return { cancelled: true };
      const test = join(dir, `dashy-test-${randomBytes(6).toString('hex')}`);
      try { await writeFile(test, '', { flag: 'wx' }); await rm(test); } catch { throw new Error("Rabtix can't save into that folder. Pick another."); }
      notBusy(); // the folder window can be open for minutes
      return useFolder(dir);
    },
    '/api/folder/reset': () => { notBusy(); return useFolder(undefined); },
    '/api/look': (b) => { keep({ look: readLook({ theme: b.theme, mode: b.mode }, readLook(d.config.look)) }); return look(); },
    '/api/photo/remove': async () => { await d.photo.remove(); keep({ look: { ...readLook(d.config.look), photo: null } }); return look(); },
    '/api/widget': (b) => { keep({ widget: { ...d.config.widget, on: on(b.on) } }); d.widget(); },
    '/api/away': (b) => {
      const change = { ...(b.on === undefined ? {} : { on: on(b.on) }), ...(b.ask === undefined ? {} : { ask: on(b.ask) }) };
      if (!Object.keys(change).length) throw new Error("That request isn't valid.");
      try { d.away.set(change); } catch { throw new Error("Couldn't save that setting."); }
    },
    '/api/away/answer': (b) => d.away.answer(str(b.id), on(b.allow)),
    '/api/code': code,
    '/api/new-code': () => {
      try { d.keys.reset(); } catch (e) {
        console.warn(`${stamp()} could not save a new pairing code: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`);
        throw new Error("Couldn't save the new code.");
      }
      d.rekey();
      return code();
    },
    '/api/files/open': (b) => d.files.open(b.id),
    '/api/files/show': (b) => d.files.show(b.id),
    '/api/startup': async (b) => {
      if (typeof b.on !== 'boolean') throw new Error('Turn Start with Windows on or off.');
      if (!d.startup) throw new Error("Start with Windows isn't available on this laptop.");
      changes++;
      return (startup = await d.startup.set(b.on));
    },
    '/api/alerts': (b) => d.alerts.set(b.patch),
    '/api/browser': (b) => {
      if (!isBrowserId(b.id)) throw new Error("That browser isn't installed on this laptop.");
      return d.youtube.setBrowser(b.id);
    },
    '/api/log': () => d.files.openPath(d.logFile, "There's no log yet."),
    '/api/show': () => d.show(),
    '/api/bye': (b) => { if (typeof b.id === 'string') d.window?.bye(b.id); },
    '/api/quit': () => { setTimeout(() => d.quit(), 100); }, // after the answer has gone
  };

  return {
    actions,
    // a window asked for the state in the last 3 s
    watched: (): boolean => now() - askedAt < WATCHED,
    upload: (drop: string, n: number, body: AsyncIterable<Uint8Array>, how: { length?: number; abort?: () => void }) => d.outbox.write(drop, n, body, how),
    photo: () => d.photo.read(),
    async setPhoto(bytes: Buffer): Promise<Look> {
      await d.photo.put(bytes);
      keep({ look: { ...readLook(d.config.look), photo: Math.max(now(), (d.config.look?.photo ?? 0) + 1) } });
      return look();
    },
    async state(windowId = ''): Promise<UiState> {
      const close = d.window?.seen(windowId);
      if (windowId) askedAt = now();
      readPlaying();
      readStartup();
      const r = d.reading(), phones = d.phones(), behind = d.link.background();
      const phoneName = phones ? d.phoneName?.() : behind.name;
      const [files, browsers, space] = await Promise.all([d.files.list(), d.youtube.browsers().catch(() => []), room()]);
      let reading: UiState['reading'] = null;
      if (r && Math.abs(now() - r.t) <= STALE) { const { t: _, ...rest } = r; reading = rest; }
      return {
        ...(close ? { closeWindow: true as const } : {}),
        version: d.version, name: d.name, phones, background: behind.count, ...(phoneName ? { phoneName } : {}), reading,
        temps: d.history.get(24).points.map((p) => ({ t: p[0], cpu: p[2] })),
        playing: now() - playingAt < PLAYING_FRESH ? playing : null,
        files,
        settings: { startup, alerts: d.alerts.get().settings, browser: browsers.find((b) => b.current)?.id ?? null, browsers: browsers.map(({ id, name }) => ({ id, name })) },
        transfers: d.xfer.list(), room: space, can: can(), ring: d.link.ringState(),
        clips: { on: d.copies.on(), items: d.copies.list().map(clipView) },
        look: look(), widget: !!d.config.widget?.on, folderChanged: d.config.receivedDir !== undefined,
        away: { on: !!d.config.away?.on, ask: !!d.config.away?.ask, status: d.away.status(), asking: d.away.asking() },
      };
    },
  };
}
