export type Stats = {
  ts: number;
  cpu: { load: number; temp: number | null; power: number | null };
  ram: { used: number; total: number };
  gpu: { name: string; load: number; temp: number; vramUsed: number; vramTotal: number; fan: number | null; power: number | null } | null;
  disk: { used: number; total: number } | null;
  net: { rx: number; tx: number }; // bytes per second
  battery: { percent: number; charging: boolean; plugged?: boolean } | null; // plugged: on the charger, also when full
  procs: { name: string; cpu: number; mem: number }[]; // top by CPU, mem in bytes
};
export const CMDS = [
  'controls.get', 'volume.set', 'mute.toggle', 'brightness.set',
  'media.playPause', 'media.next', 'media.prev', 'media.shuffle', 'media.repeat', 'media.pick', 'discord.press', 'gpu.reset', 'pc.lock', 'pc.sleep', 'pc.shutdown', 'pc.cancelShutdown', 'pc.boost',
  'yt.open', 'yt.search', 'yt.state', 'yt.playPause', 'yt.seek', 'yt.volume', 'yt.fullscreen', 'yt.next', 'yt.prev', 'yt.signin', 'yt.account', 'yt.jump', 'yt.queue', 'yt.queueAdd', 'yt.queueRemove', 'yt.queueClear', 'yt.browsers', 'yt.setBrowser',
  'clip.send', 'clip.use', 'clip.delete', 'clip.get',
  'tasks.list', 'tasks.focus', 'tasks.end', 'tasks.info', 'tasks.scan', 'tasks.normal',
  'apps.list', 'apps.icons', 'apps.open',
  'mixer.list', 'mixer.set', 'mixer.mute',
  'history.get',
  'alerts.get', 'alerts.set', 'alerts.test',
  'startup.get', 'startup.set',
  'sensors.get',
  'power.get', 'power.keepAwake', 'power.mode',
  'input.key', 'input.text', 'input.click', 'input.release',
  'screen.list', 'screen.peek',
  'file.begin', 'file.chunk', 'file.status', 'file.end', 'file.cancel', 'file.list', 'file.read',
  'xfer.offer', 'xfer.state', 'xfer.chunk', 'xfer.end', 'xfer.answer', 'xfer.read', 'xfer.got', 'xfer.cancel', 'xfer.room',
  'link.open', 'sent.get', 'ring.found',
] as const;
export type Cmd = (typeof CMDS)[number];
export type CmdArgs = { level?: number; url?: string; query?: string; delta?: number; to?: number; kind?: string; text?: string; image?: string; id?: number | string; videoId?: string; app?: string; title?: string; channel?: string; duration?: string; next?: boolean; browser?: string; name?: string; appId?: string; appIds?: string[]; refresh?: boolean; on?: boolean; minutes?: number; screen?: boolean; mode?: string; key?: string; mods?: string[]; b?: string; double?: boolean; fileId?: string; offset?: number; length?: number; size?: number; data?: string; maxSide?: number; quality?: number; screenId?: number; hours?: number; alerts?: unknown; offerId?: string; files?: unknown; file?: number; accept?: boolean; noRoom?: boolean; saved?: number; reason?: string; follow?: boolean };
// Start with Windows. other: the Startup folder's Rabtix.lnk starts Rabtix from another folder (left out otherwise).
export type StartupInfo = { supported: boolean; on: boolean; other?: boolean };
// Why there is or isn't a processor temperature from LibreHardwareMonitor. off: nothing answers, or it is something else.
export type LhmState = 'ok' | 'off' | 'locked' | 'no-temp';
export type AlertKind = 'hot' | 'low' | 'charged' | 'sleep' | 'shutdown' | 'test' | 'hidden';
export type AlertSettings = { hot: { on: boolean; limit: number }; low: { on: boolean; limit: number }; charged: { on: boolean; limit: number }; power: { on: boolean }; hidden: { on: boolean } };
export type Alert = { id: number; at: number; kind: AlertKind; title: string; text: string; name?: string }; // name: the program, for 'hidden'
export const KEYS = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'Space', 'Enter', 'Tab', 'Esc', 'Backspace', 'Delete', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
] as const;
export type KeyId = (typeof KEYS)[number];
export const MODS = ['ctrl', 'alt', 'shift', 'win'] as const;
// Fire-and-forget input from the phone (no reply, accepted only after login).
export type InMsg = { type: 'in'; k: 'move' | 'scroll'; dx: number; dy: number } | { type: 'in'; k: 'btn'; b: 'left' | 'right'; down: boolean };
export type MixerApp = { app: string; name: string; volume: number; muted: boolean; active: boolean }; // app = lowercase program key, name = display name, volume 0-100
export type PowerMode = 'efficiency' | 'balanced' | 'performance';
export type PowerInfo = { keepAwake: boolean; screen: boolean; until: number | null; mode: PowerMode | null }; // until = epoch ms the laptop may sleep again, null = until turned off
export type ClipContent = { kind: 'text'; text: string } | { kind: 'image'; image: string }; // image = data URL
export type ClipItem = { id: number; at: number; from: 'laptop' | 'phone' } & ({ kind: 'text'; text: string } | { kind: 'image'; image: string }); // image = the preview; the full picture comes from clip.get
export type YtResult = { kind: 'video' | 'playlist'; id: string; title: string; channel: string; duration: string; thumb: string };
export type YtState = { title: string; playing: boolean; ended: boolean; position: number; duration: number; volume: number; muted: boolean; ad: boolean; url: string; playlist: { title: string; items: { id: string; title: string; duration: string; current: boolean }[] } | null };
export type ControlsState = { volume: number; muted: boolean; brightness: number | null };

export type ClientMsg =
  | { type: 'hello'; role?: 'watch' | 'files'; since?: number; device?: string; name?: string; can?: string[] } // since = the last alert number seen; device = the phone's random id
  | { type: 'cmd'; id: number; cmd: Cmd; args?: CmdArgs }
  | InMsg;
export type NowPlaying = { key: string; title: string; artist: string; album: string; playing: boolean; position: number; duration: number;
  shuffle?: boolean | null; repeat?: 'off' | 'track' | 'list' | null; // null = this player can't do it
  app?: string; sessions?: { app: string; playing: boolean }[] }; // which program is playing, and every program that has media controls // seconds
export type LyricLine = { t: number; text: string };
export type Lyrics = { synced: boolean; lines: LyricLine[] };

export type YtAccount = { signedIn: boolean; avatar: string | null; name: string | null };

export type WatchStatus = { cpu: number | null; temp: number | null; battery: number | null; plugged: boolean | null };

export type ServerMsg =
  | { type: 'ready'; name?: string; version?: string; features?: string[]; away?: { url: string; room: string } | null }
  | ({ type: 'alert' } & Alert) // watchers only
  | ({ type: 'status' } & WatchStatus) // watchers only
  | ({ type: 'stats' } & Stats)
  | { type: 'nowPlaying'; track: NowPlaying | null }
  | { type: 'art'; key: string; data: string | null }
  | { type: 'clipList'; items: ClipItem[] }
  | { type: 'clipAdd'; item: ClipItem }
  | { type: 'clipDel'; id: number }
  | ({ type: 'lyrics'; key: string } & { synced: boolean; lines: LyricLine[] | null })
  | { type: 'ytAccount'; account: YtAccount; timedOut: boolean }
  | { type: 'xfer'; offerId: string; state: string; error?: string } // to the offer's own files connection
  | { type: 'offer'; offerId: string; count: number; total: number; files: { name: string; size: number }[]; secondsLeft: number }
  | { type: 'offerEnd'; offerId: string }
  | { type: 'sent'; id: string; kind: 'link'; url: string } | { type: 'sent'; id: string; kind: 'text' }
  | { type: 'ring'; id: string; seconds: number } | { type: 'ringStop'; id: string }
  | { type: 'key'; id: string; key: string } // to a phone that came in with the QR code: its own key from now on
  | { type: 'result'; id: number; ok: boolean; data?: unknown; error?: string };

export function parseClientMsg(raw: string, maxLen = 4096): ClientMsg | null {
  if (raw.length > maxLen) return null;
  try {
    const m = JSON.parse(raw);
    if (!m || typeof m !== 'object') return null;
    if (m.type === 'hello') {
      return {
        type: 'hello',
        ...(m.role === 'watch' || m.role === 'files' ? { role: m.role as 'watch' | 'files' } : {}),
        ...(typeof m.name === 'string' && m.name ? { name: m.name.slice(0, 40).replace(/[\uD800-\uDBFF]$/, '') } : {}),
        ...(Array.isArray(m.can) ? { can: (m.can as unknown[]).filter((x): x is string => typeof x === 'string' && x.length <= 20).slice(0, 10) } : {}),
        ...(Number.isFinite(m.since) && m.since >= 0 ? { since: m.since } : {}),
        ...(typeof m.device === 'string' && m.device.length > 0 && m.device.length <= 64 ? { device: m.device } : {}),
      };
    }
    if (m.type === 'in') { // shape only: the input hub validates and clamps the values
      if ((m.k === 'move' || m.k === 'scroll') && 'dx' in m && 'dy' in m) return { type: 'in', k: m.k, dx: m.dx, dy: m.dy };
      if (m.k === 'btn' && (m.b === 'left' || m.b === 'right') && typeof m.down === 'boolean') return { type: 'in', k: 'btn', b: m.b, down: m.down };
      return null;
    }
    if (m.type === 'cmd' && Number.isInteger(m.id) && (CMDS as readonly string[]).includes(m.cmd)) {
      // args are validated by the dispatcher so a bad level gets an error reply, not silence
      return { type: 'cmd', id: m.id, cmd: m.cmd, args: m.args && typeof m.args === 'object' ? m.args : undefined };
    }
  } catch {}
  return null;
}
