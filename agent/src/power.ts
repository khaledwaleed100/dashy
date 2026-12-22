import type { PowerInfo, PowerMode } from './protocol.ts';

// Keep awake + Windows power mode. The helper holds the real state; the hub adds the deadline timer
// (it lives here so Keep awake still ends with no phone connected).
export type PowerSource = {
  state(): Promise<{ holding: boolean; screen: boolean; mode: PowerMode | null }>;
  hold(on: boolean, screen: boolean): Promise<void>;
  setMode(mode: PowerMode): Promise<PowerMode | null>; // the mode read back, null = unsupported
};
export type PowerHub = {
  get(): Promise<PowerInfo>;
  keepAwake(a: { on: boolean; minutes?: number; screen?: boolean }): Promise<PowerInfo>;
  setMode(mode: PowerMode): Promise<PowerInfo>;
  close(): void;
};

const BAD_MINUTES = 'Pick 1 hour, 2 hours or until you turn it off.';

export function createPower(o: { source: PowerSource; now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void }): PowerHub {
  const { source, now = Date.now } = o;
  const setTimer = o.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let on = false, screen = false, until: number | null = null, timer: unknown = null;

  const reset = () => { if (timer !== null) clearTimer(timer); timer = null; until = null; on = false; screen = false; };
  const arm = (minutes: number) => {
    if (timer !== null) clearTimer(timer);
    timer = null; until = null;
    if (minutes > 0) {
      const ms = minutes * 60_000;
      until = now() + ms;
      timer = setTimer(() => { timer = null; reset(); void source.hold(false, false).catch(() => {}); }, ms);
    }
  };
  const get = async (): Promise<PowerInfo> => {
    const s = await source.state();
    if (on && !s.holding) reset(); // helper restarted or lost it: nothing is held any more
    return { keepAwake: s.holding, screen: s.holding && s.screen, until: on && s.holding ? until : null, mode: s.mode };
  };
  return {
    get,
    async keepAwake(a) {
      if (typeof a.on !== 'boolean') throw new Error('Turn Keep awake on or off.');
      if (a.minutes !== undefined && a.minutes !== 0 && a.minutes !== 60 && a.minutes !== 120) throw new Error(BAD_MINUTES);
      if (!a.on) {
        const was = on;
        reset(); // state is cleared even if the release fails
        if (was) await source.hold(false, false);
        return get();
      }
      const wantScreen = a.screen ?? (on ? screen : false);
      try { await source.hold(true, wantScreen); } catch (e) { reset(); throw e; }
      if (!on || a.minutes !== undefined) arm(a.minutes ?? 0);
      on = true; screen = wantScreen;
      return get();
    },
    async setMode(mode) {
      const m = await source.setMode(mode);
      if (m === null) throw new Error("This laptop doesn't allow changing the power mode from here.");
      return get();
    },
    close() { if (timer !== null) clearTimer(timer); timer = null; },
  };
}

export function fakePowerSource(): PowerSource {
  let holding = false, screen = false, mode: PowerMode | null = 'balanced';
  return {
    state: async () => ({ holding, screen, mode }),
    hold: async (on, s) => { holding = on; screen = on && s; },
    setMode: async (m) => { mode = m; return mode; },
  };
}
