import type { MixerApp } from './protocol.ts';

// Sound by app: one row per program that has an audio session. `null` from list() means the audio API could not start.
// set() is false / mute() is null when no session of that program exists.
export type MixerSource = { list(): Promise<MixerApp[] | null>; set(app: string, level: number): Promise<boolean>; mute(app: string): Promise<boolean | null> };
export type MixerHub = { list(): Promise<MixerApp[] | null>; set(app: string, level: number): Promise<void>; mute(app: string): Promise<boolean> };

const GONE = "That program isn't playing sound any more.";
const OFF = "Sound by app isn't available on this laptop.";

export function createMixer(o: { source: MixerSource }): MixerHub {
  const { source } = o;
  // A miss is either "the program went away" or "the audio API is down"; only a fresh list tells them apart.
  const miss = async (): Promise<never> => { throw new Error((await source.list()) === null ? OFF : GONE); };
  return {
    async list() {
      const rows = await source.list();
      if (!rows) return null;
      return [...rows].sort((a, b) => Number(b.active) - Number(a.active) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name));
    },
    async set(app, level) {
      const l = Math.min(100, Math.max(0, Math.round(level)));
      if (!(await source.set(app, l))) await miss();
    },
    async mute(app) {
      const m = await source.mute(app);
      if (m === null) return miss();
      return m;
    },
  };
}

// In-memory stand-in for development and non-Windows machines.
export function fakeMixerSource(): MixerSource {
  const rows: MixerApp[] = [
    { app: 'chrome', name: 'Google Chrome Canary (Developer Preview Build)', volume: 80, muted: false, active: true },
    { app: 'spotify', name: 'Spotify', volume: 55, muted: false, active: true },
    { app: 'discord', name: 'Discord', volume: 100, muted: false, active: false },
  ];
  return {
    list: async () => rows.map((r) => ({ ...r })),
    set: async (app, level) => { const r = rows.find((x) => x.app === app); if (r) r.volume = level; return !!r; },
    mute: async (app) => { const r = rows.find((x) => x.app === app); if (!r) return null; r.muted = !r.muted; return r.muted; },
  };
}
