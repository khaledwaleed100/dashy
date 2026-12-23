// What the laptop's window can see and do. The HTTP side, and who may call it, is in server.ts.
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import type { Alerts } from '../alerts.ts';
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

export type UiState = {
  closeWindow?: true; // another window has taken over, or Dashy is quitting
  version: string; name: string; phones: number;
  reading: Omit<Reading, 't'> | null;
  temps: { t: number; cpu: number | null }[]; // 24 h of processor temperature
  playing: { title: string; artist: string; status: string } | null; // status: 'playing' or 'paused'
  files: ReceivedFile[]; // newest first, max 100; open:false = folder only
  settings: { startup: StartupState | null; alerts: AlertSettings; browser: string | null; browsers: { id: string; name: string }[] };
};

export type UiApiDeps = {
  version: string; name: string; ip: string;
  config: Config; save(c: Config): void; // save throws when it couldn't
  rekey(token: string): void;
  phones(): number;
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
  now?: () => number;
};

const STALE = 2 * 60_000; // an older reading says nothing about now
const PLAYING_FRESH = 5000, PLAYING_EVERY = 900, STARTUP_EVERY = 30_000;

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
    const payload = pairingPayload(d.ip, d.config.port, d.config.token);
    return { svg: await QRCode.toString(payload, { type: 'svg', margin: 2, color: { dark: '#04100c', light: '#ffffff' } }), code: payload };
  };

  const actions: Record<string, (body: Record<string, unknown>) => unknown> = {
    '/api/code': code,
    '/api/new-code': () => {
      const was = d.config.token, token = randomBytes(16).toString('hex');
      d.config.token = token;
      try { d.save(d.config); } catch (e) {
        d.config.token = was;
        console.warn(`[${new Date().toLocaleTimeString()}] could not save a new pairing code: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`);
        throw new Error("Couldn't save the new code.");
      }
      d.rekey(token);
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
    async state(windowId = ''): Promise<UiState> {
      const close = d.window?.seen(windowId);
      readPlaying();
      readStartup();
      const r = d.reading();
      const [files, browsers] = await Promise.all([d.files.list(), d.youtube.browsers().catch(() => [])]);
      let reading: UiState['reading'] = null;
      if (r && Math.abs(now() - r.t) <= STALE) { const { t: _, ...rest } = r; reading = rest; }
      return {
        ...(close ? { closeWindow: true as const } : {}),
        version: d.version, name: d.name, phones: d.phones(), reading,
        temps: d.history.get(24).points.map((p) => ({ t: p[0], cpu: p[2] })),
        playing: now() - playingAt < PLAYING_FRESH ? playing : null,
        files,
        settings: { startup, alerts: d.alerts.get().settings, browser: browsers.find((b) => b.current)?.id ?? null, browsers: browsers.map(({ id, name }) => ({ id, name })) },
      };
    },
  };
}
