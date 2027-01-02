export type Stats = {
  ts: number;
  cpu: { load: number; temp: number | null; power: number | null };
  ram: { used: number; total: number };
  gpu: { name: string; load: number; temp: number; vramUsed: number; vramTotal: number; fan: number | null; power: number | null } | null;
  disk: { used: number; total: number } | null;
  net: { rx: number; tx: number };
  battery: { percent: number; charging: boolean; plugged?: boolean } | null; // plugged: on the charger, also when full
  procs: { name: string; cpu: number; mem: number }[];
};
// id: 'pair' while all we have is the QR code's secret; then this phone's own id. key: 64 hex.
// away: the relay and this laptop's room on it, as the laptop said; only while "Use away from home" is on.
export type Away = { url: string; room: string };
export type Pairing = { url: string; id: string; key: string; away?: Away };

export type NowPlaying = { key: string; title: string; artist: string; album: string; playing: boolean; position: number; duration: number;
  shuffle?: boolean | null; repeat?: 'off' | 'track' | 'list' | null; // null / missing = this player can't do it
  app?: string; sessions?: { app: string; playing: boolean }[] };
export type TrackState = NowPlaying & { at: number }; // `at`: when the position was received (ms)
export type LyricLine = { t: number; text: string };
export type LyricsState = { key: string; synced: boolean; lines: LyricLine[] | null };
export type ArtState = { key: string; data: string | null };

export type YtResult = { kind: 'video' | 'playlist'; id: string; title: string; channel: string; duration: string; thumb: string };
export type QueueItem = { id: string; title: string; channel: string; duration: string; thumb: string };
export type YtState = { title: string; playing: boolean; ended: boolean; position: number; duration: number; volume: number; muted: boolean; ad: boolean; url: string;
  playlist: { title: string; items: { id: string; title: string; duration: string; current: boolean }[] } | null };

/** Reply of `clip.get`: the full picture as a data URL (PNG, or JPEG for big ones). */
export type ClipFull = { image: string };
export type ClipItem = { id: number; at: number; from: 'laptop' | 'phone' } & ({ kind: 'text'; text: string } | { kind: 'image'; image: string });

/** Reply of `yt.account`, and the account inside the pushed `ytAccount` message. */
export type YtAccount = { signedIn: boolean; avatar: string | null; name: string | null };
/** One entry of `yt.browsers`. */
export type YtBrowser = { id: string; name: string; current: boolean };

/** One entry of `tasks.list`: every process of a program, grouped (cpu in %, mem in bytes). */
export type TaskGroup = { name: string; count: number; cpu: number; mem: number; canEnd: boolean; window?: boolean; windows?: boolean; odd?: boolean }; // the last three: laptops with the 'hidden' feature
export type ProgramUse = { cpu: number; mem: number; gpu: number | null };
export type ProgramInfo = { name: string; running: boolean; window: boolean; windows: boolean; odd: boolean; ignored: boolean; folder: string | null; publisher: string | null; signature: 'valid' | 'invalid' | 'unsigned' | 'unknown'; startup: boolean | null; cpu: number | null; mem: number | null; gpu: number | null; normal: ProgramUse | null };

/** One entry of `apps.list`: a program the laptop can open. */
export type AppEntry = { id: string; name: string };

/** One entry of `mixer.list`: a program with a sound session. `app` is the lowercase key, `name` what to show, `volume` 0-100. */
export type MixerApp = { app: string; name: string; volume: number; muted: boolean; active: boolean };
export type PowerMode = 'efficiency' | 'balanced' | 'performance';
/** Reply of `power.get`: `until` is the epoch ms the laptop may sleep again, null = until turned off. */
export type PowerInfo = { keepAwake: boolean; screen: boolean; until: number | null; mode: PowerMode | null };

/** Reply of `sensors.get`: why there is or isn't a processor temperature. off: nothing answers, or it is something else. */
export type LhmState = 'ok' | 'off' | 'locked' | 'no-temp';
/** Reply of `startup.get` / `startup.set`. other: a Rabtix in another folder is the one that starts with Windows. */
export type StartupInfo = { supported: boolean; on: boolean; other?: boolean };
/** The laptop's alert choices, shared by every paired phone. */
export type AlertSettings = { hot: { on: boolean; limit: number }; low: { on: boolean; limit: number }; charged: { on: boolean; limit: number }; power: { on: boolean }; hidden?: { on: boolean } };

/** Something the laptop sent to this phone (`sent`). A text is fetched with `sent.get`. */
export type SentItem = { id: string; kind: 'text' } | { id: string; kind: 'link'; url: string };
