import type { MixerApp } from './protocol';

/**
 * Take a fresh program list from the laptop but keep the volume the user just set on a slider.
 * `local` maps a program to when it was last changed here (ms); within `holdMs` of `now` the volume from `current` wins.
 */
export function mergeMixer(rows: readonly MixerApp[], local: ReadonlyMap<string, number>, now: number, holdMs = 1500, current: readonly MixerApp[] = []): MixerApp[] {
  return rows.map((r) => {
    const at = local.get(r.app);
    if (at === undefined || now - at >= holdMs) return { ...r };
    const mine = current.find((c) => c.app === r.app);
    return { ...r, volume: mine ? mine.volume : r.volume };
  });
}
