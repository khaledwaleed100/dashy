import type { Cmd, CmdArgs, ControlsState, LhmState, StartupInfo } from './protocol.ts';
import type { ClipboardHub } from './clipboard.ts';
import type { AppsHub } from './apps.ts';
import type { TasksHub } from './tasks.ts';
import type { HiddenHub } from './hidden.ts';
import type { MixerHub } from './mixer.ts';
import type { PowerHub } from './power.ts';
import type { InputHub } from './input.ts';
import { MSG as FILE_MSG, type Room, type ToPhone } from './xfer.ts';
import type { PhoneLink } from './phoneLink.ts';
import { parseWebLink } from './links.ts';
import type { ScreenHub } from './screen.ts';
import type { History } from './history.ts';
import type { Alerts } from './alerts.ts';
import type { Startup, StartupState } from './startup.ts';
import type { YouTube } from './youtube.ts';
import { isBrowserId } from './browsers.ts';
import { parseYoutubeUrl } from './youtubeScripts.ts';

export interface Controls {
  get(): Promise<ControlsState>;
  setVolume(level: number): Promise<void>;
  toggleMute(): Promise<boolean>; // returns the new muted state
  setBrightness(level: number): Promise<void>;
  media(key: 'playPause' | 'next' | 'prev' | 'shuffle' | 'repeat'): Promise<void>;
  discord(kind: 'mute' | 'deafen'): Promise<void>; // presses the key Discord is set to listen for
  gpuReset(): Promise<void>;
  lock(): Promise<void>;
  pickSource(app: string): Promise<void>; // '' = automatic (whichever player is playing)
  sleep(): Promise<void>;
  shutdown(): Promise<void>; // 10 s countdown, so it can be cancelled
  cancelShutdown(): Promise<void>;
  boost(): Promise<{ freed: number }>; // bytes of RAM released
}

// In-memory stand-in used for development and on non-Windows machines.
export function fakeControls(onMedia?: (k: 'playPause' | 'next' | 'prev' | 'shuffle' | 'repeat') => void, onPick?: (app: string) => void): Controls {
  const st: ControlsState = { volume: 50, muted: false, brightness: 60 };
  return {
    get: async () => ({ ...st }),
    setVolume: async (l) => { st.volume = l; },
    toggleMute: async () => (st.muted = !st.muted),
    setBrightness: async (l) => { st.brightness = l; },
    media: async (k) => onMedia?.(k), pickSource: async (a) => onPick?.(a), discord: async () => {}, gpuReset: async () => {}, lock: async () => {}, sleep: async () => {}, shutdown: async () => {}, cancelShutdown: async () => {},
    boost: async () => ({ freed: 1_288_490_188 }),
  };
}

const videoId = (a?: CmdArgs): string => {
  if (typeof a?.videoId !== 'string' || !/^[\w-]{11}$/.test(a.videoId)) throw new Error("That isn't a valid video.");
  return a.videoId;
};
const level = (a?: CmdArgs) => {
  if (!Number.isInteger(a?.level) || a!.level! < 0 || a!.level! > 100) throw new Error('Level must be a whole number between 0 and 100.');
  return a!.level!;
};

// Disruptive commands (GPU reset, shutdown) can't be repeated within cooldownMs (a double tap must not reset twice).
export function createDispatcher(c: Controls, opts: { now?: () => number; cooldownMs?: number; youtube?: YouTube; clipboard?: ClipboardHub; tasks?: TasksHub; hidden?: HiddenHub; apps?: AppsHub; mixer?: MixerHub; power?: PowerHub; input?: InputHub; files?: ToPhone; openLink?: (url: string) => Promise<void>; room?: () => Promise<Room>; sent?: Pick<PhoneLink, 'get' | 'found'>; screen?: ScreenHub; history?: Pick<History, 'get'>; alerts?: Pick<Alerts, 'get' | 'set' | 'test' | 'ownPowerAction' | 'cancelOwnPowerAction'>; startup?: Startup; sensors?: () => Promise<{ lhm: LhmState }> } = {}) {
  const { now = Date.now, cooldownMs = 5000, youtube, clipboard, tasks, apps, mixer, power, input, files, screen, history, alerts, startup, sensors, openLink, room, sent, hidden } = opts;
  const hiddenHub = () => { if (!hidden) throw new Error('This laptop cannot look at programs with no window.'); return hidden; };
  const opened: number[] = []; // when the last links were opened
  const alertHub = () => { if (!alerts) throw new Error('Alerts are not available on this laptop.'); return alerts; };
  const historyHub = () => { if (!history) throw new Error('History is not available on this laptop.'); return history; };
  const screenHub = () => { if (!screen) throw new Error('Screen peek is not available on this laptop.'); return screen; };
  const fileHub = () => { if (!files) throw new Error('Files are not available on this laptop.'); return files; };
  const fileName = (a?: CmdArgs) => { if (a?.name === undefined || a.name === null || a.name === '') throw new Error('Which file?'); return a.name; };
  const inHub = () => { if (!input) throw new Error("Remote input isn't available on this laptop."); return input; };
  const powHub = () => { if (!power) throw new Error('Power controls are not available on this laptop.'); return power; };
  const mixHub = () => { if (!mixer) throw new Error("Sound by app isn't available on this laptop."); return mixer; };
  const mixApp = (a?: CmdArgs) => { if (typeof a?.app !== 'string' || a.app.length < 1 || a.app.length > 200) throw new Error('Which program?'); return a.app; };
  const appHub = () => { if (!apps) throw new Error('Apps are not available on this laptop.'); return apps; };
  const appStr = (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= 300;
  const taskHub = () => { if (!tasks) throw new Error('Tasks are not available on this laptop.'); return tasks; };
  const progName = (a?: CmdArgs) => {
    if (typeof a?.name !== 'string' || a.name.length < 1 || a.name.length > 200) throw new Error('Which program?');
    return a.name;
  };
  const clip = () => { if (!clipboard) throw new Error('The clipboard is not available on this laptop.'); return clipboard; };
  const yt = () => { if (!youtube) throw new Error('YouTube control is not available on this laptop.'); return youtube; };
  const last = new Map<string, number>();
  const guarded = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t = now();
    if (t - (last.get(name) ?? -Infinity) < cooldownMs) throw new Error('Please wait a few seconds before doing that again.');
    last.set(name, t);
    return fn();
  };
  // A sleep or shutdown asked for here isn't announced, unless the laptop didn't do it after all.
  const ownPower = async (fn: () => Promise<void>) => {
    const undo = alerts?.ownPowerAction(); // first: Windows may announce it before fn returns
    try { await fn(); } catch (e) { undo?.(); throw e; }
  };
  const startupInfo = ({ on, other }: StartupState): StartupInfo => ({ supported: true, on, ...(other ? { other } : {}) });
  return async (cmd: Cmd, args?: CmdArgs): Promise<unknown> => {
    switch (cmd) {
      case 'controls.get': return c.get();
      case 'volume.set': return c.setVolume(level(args));
      case 'mute.toggle': return c.toggleMute();
      case 'brightness.set': return c.setBrightness(level(args));
      case 'media.playPause': return c.media('playPause');
      case 'media.next': return c.media('next');
      case 'media.prev': return c.media('prev');
      case 'media.pick': {
        const a = args?.app;
        if (typeof a !== 'string' || a.length > 200) throw new Error('Pick a source from the list.');
        return c.pickSource(a);
      }
      case 'media.shuffle': return c.media('shuffle');
      case 'media.repeat': return c.media('repeat');
      case 'discord.press': {
        if (args?.kind !== 'mute' && args?.kind !== 'deafen') throw new Error('Pick Discord mute or deafen.');
        return c.discord(args.kind);
      }
      case 'gpu.reset': return guarded('gpu', () => c.gpuReset());
      case 'pc.sleep': return guarded('sleep', () => ownPower(() => c.sleep()));
      case 'pc.shutdown': return guarded('shutdown', () => ownPower(() => c.shutdown()));
      case 'pc.cancelShutdown': return c.cancelShutdown().then(() => alerts?.cancelOwnPowerAction());
      case 'pc.boost': return c.boost();
      case 'pc.lock': return c.lock();
      case 'clip.send': {
        const h = clip(), { kind, text, image } = args ?? {};
        if (kind === 'text' && text) {
          if (text.length > 1_000_000) throw new Error('That text is too large to send.');
          return h.send({ kind: 'text', text });
        }
        if (kind === 'image') {
          if (!image || !/^data:image\/(png|jpeg|webp);base64,/.test(image)) throw new Error("That isn't a picture the laptop can use.");
          if (image.length > 11_500_000) throw new Error('That picture is too large to send (8 MB limit).');
          return h.send({ kind: 'image', image });
        }
        throw new Error('Nothing to send.');
      }
      case 'clip.use': { const id = Number.isInteger(args?.id) ? args!.id as number : NaN; if (Number.isNaN(id)) throw new Error('Which item?'); return clip().use(id); }
      case 'clip.delete': { const id = Number.isInteger(args?.id) ? args!.id as number : NaN; if (Number.isNaN(id)) throw new Error('Which item?'); return clip().remove(id); }
      case 'clip.get': { const id = Number.isInteger(args?.id) ? args!.id as number : NaN; if (Number.isNaN(id)) throw new Error('Which item?'); return clip().get(id); }
      case 'tasks.list': return taskHub().list().then((l) => (hidden ? l.map((g) => ({ ...g, ...hidden.flags(g.name) })) : l));
      case 'tasks.info': { const h = hiddenHub(); return h.info(progName(args)); }
      case 'tasks.scan': { const h = hiddenHub(); return h.scan(progName(args)); }
      case 'tasks.normal': {
        const h = hiddenHub(), n = progName(args), on = args?.on;
        if (typeof on !== 'boolean') throw new Error('Is it normal or not?');
        return h.normal(n, on);
      }
      case 'tasks.focus': { const h = taskHub(); return h.focus(progName(args)); }
      case 'tasks.end': {
        const h = taskHub(), n = progName(args);
        // ending goes by name: it would take the real part of Windows down with the look-alike
        if (hidden?.flags(n)?.odd) throw new Error("A real part of Windows has the same name, so Dashy can't safely close only this one. End it in Task Manager on your laptop.");
        return guarded(`end:${n.toLowerCase()}`, () => h.end(n));
      }
      case 'apps.list': return appHub().list(args?.refresh === true);
      case 'apps.icons': {
        const h = appHub(), ids = args?.appIds;
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > 24 || !ids.every(appStr)) throw new Error('Which programs?');
        return h.icons(ids);
      }
      case 'apps.open': {
        const h = appHub();
        if (!appStr(args?.appId)) throw new Error('Which program?');
        return h.open(args!.appId!);
      }
      case 'mixer.list': return mixHub().list();
      case 'mixer.set': { const h = mixHub(), a = mixApp(args); return h.set(a, level(args)); }
      case 'mixer.mute': { const h = mixHub(); return h.mute(mixApp(args)); }
      case 'input.key': return inHub().key({ key: args?.key, mods: args?.mods });
      case 'input.text': return inHub().text(args?.text);
      case 'input.click': return inHub().click({ b: args?.b, double: args?.double });
      case 'input.release': return inHub().release();
      case 'screen.list': return screenHub().list();
      case 'screen.peek': return screenHub().peek({ screenId: args?.screenId, maxSide: args?.maxSide, quality: args?.quality, follow: args?.follow, near: args?.near });
      // an old phone app: it sends files the old way
      case 'file.begin': case 'file.chunk': case 'file.status': case 'file.end': throw new Error(FILE_MSG.update);
      case 'file.cancel': return { saved: false };
      case 'xfer.room': { if (!room) throw new Error('Files are not available on this laptop.'); return room(); }
      case 'xfer.offer': case 'xfer.state': case 'xfer.chunk': case 'xfer.end': case 'xfer.answer': case 'xfer.read': case 'xfer.got': case 'xfer.cancel':
        throw new Error("That isn't allowed here."); // only a "files" connection moves files
      case 'link.open': {
        if (!openLink) throw new Error('Opening links is not available on this laptop.');
        const url = parseWebLink(args?.url);
        if (!url) throw new Error("That isn't a web link.");
        const t = now();
        while (opened.length && t - opened[0] >= 10_000) opened.shift();
        if (opened.length >= 5) throw new Error('Too many links at once. Wait a moment.');
        opened.push(t);
        await openLink(url);
        return { host: new URL(url).host };
      }
      case 'sent.get': { if (!sent) throw new Error("That isn't there any more."); return sent.get(args?.id); }
      case 'ring.found': { sent?.found(args?.id); return {}; }
      case 'file.list': return fileHub().list();
      case 'file.read': { const h = fileHub(); return h.read({ name: fileName(args), offset: args?.offset, length: args?.length }); }
      case 'history.get': {
        const h = historyHub(), n = args?.hours;
        if (n !== 1 && n !== 6 && n !== 24) throw new Error('Pick 1, 6 or 24 hours.');
        return h.get(n);
      }
      case 'alerts.get': return { ...alertHub().get(), ...(hidden ? { normal: hidden.normals() } : {}) };
      case 'alerts.set': return alertHub().set(args?.alerts);
      case 'alerts.test': return alertHub().test();
      case 'startup.get': return startup ? startupInfo(await startup.get()) : { supported: false, on: false };
      case 'startup.set': {
        const on = args?.on;
        if (typeof on !== 'boolean') throw new Error('Turn Start with Windows on or off.');
        if (!startup) throw new Error("Start with Windows isn't available on this laptop.");
        return startupInfo(await startup.set(on));
      }
      case 'sensors.get': {
        if (!sensors) throw new Error("This laptop can't check its temperature sensor.");
        try { return await sensors(); } catch { throw new Error("Couldn't check the temperature sensor."); } // the real reason can hold an address
      }
      case 'power.get': return powHub().get();
      case 'power.keepAwake': {
        const h = powHub(), { on, minutes, screen } = args ?? {};
        if (typeof on !== 'boolean') throw new Error('Turn Keep awake on or off.');
        if (minutes !== undefined && minutes !== 0 && minutes !== 60 && minutes !== 120) throw new Error('Pick 1 hour, 2 hours or until you turn it off.');
        if (screen !== undefined && typeof screen !== 'boolean') throw new Error('Keep screen on must be on or off.');
        return h.keepAwake({ on, minutes, screen });
      }
      case 'power.mode': {
        const h = powHub(), m = args?.mode;
        if (m !== 'efficiency' && m !== 'balanced' && m !== 'performance') throw new Error('Which power mode?');
        return h.setMode(m);
      }
      case 'yt.state': return yt().state();
      case 'yt.playPause': return yt().playPause();
      case 'yt.fullscreen': return yt().fullscreen();
      case 'yt.next': return yt().next();
      case 'yt.prev': return yt().prev();
      case 'yt.jump': return yt().jump(videoId(args));
      case 'yt.queue': return yt().queue();
      case 'yt.queueClear': return yt().queueClear();
      case 'yt.queueRemove': return yt().queueRemove(videoId(args));
      case 'yt.queueAdd': {
        const t = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : ''); // whatever the phone sends is trimmed, never trusted
        return yt().queueAdd({ id: videoId(args), title: t(args?.title, 200), channel: t(args?.channel, 120), duration: t(args?.duration, 12) }, !!args?.next);
      }
      case 'yt.browsers': return yt().browsers();
      case 'yt.setBrowser': {
        if (typeof args?.browser !== 'string') throw new Error('Pick a browser from the list.');
        if (!isBrowserId(args.browser)) throw new Error("That browser isn't installed on this laptop.");
        return yt().setBrowser(args.browser);
      }
      case 'yt.signin': return yt().signIn();
      case 'yt.account': return yt().account();
      case 'yt.volume': return yt().volume(level(args));
      case 'yt.open': {
        const url = parseYoutubeUrl(args?.url ?? '');
        if (!url) throw new Error("That isn't a YouTube link.");
        return yt().open(url);
      }
      case 'yt.search': {
        const q = (args?.query ?? '').trim();
        if (!q) throw new Error('Type something to search for.');
        if (q.length > 200) throw new Error('That search is too long.');
        return yt().search(q);
      }
      case 'yt.seek': {
        const { delta, to } = args ?? {};
        if (Number.isFinite(to)) return yt().seek({ to: Math.max(0, to!) });
        if (Number.isFinite(delta)) return yt().seek({ delta: Math.max(-3600, Math.min(3600, delta!)) });
        throw new Error("Couldn't seek: no position given.");
      }
    }
  };
}
