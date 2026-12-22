import type { MixerApp } from './protocol';

/** A local change to a program's slider: when it last moved (ms), the volume the user set, and whether a finger is still on it. */
export type LocalMix = { at: number; volume: number; held?: boolean };

/**
 * Take a fresh program list from the laptop but keep what the user just set on a slider.
 * Rule: a held program always keeps its local volume; otherwise the local volume wins while
 * `now - at < holdMs`, and at exactly `holdMs` (or later) the laptop's volume wins.
 * Programs missing from `rows` are dropped. Pure: neither input is changed.
 */
export function mergeMixer(rows: readonly MixerApp[], local: ReadonlyMap<string, LocalMix>, now: number, holdMs = 1500): MixerApp[] {
  return rows.map((r) => {
    const l = local.get(r.app);
    return l && (l.held || now - l.at < holdMs) ? { ...r, volume: l.volume } : { ...r };
  });
}
