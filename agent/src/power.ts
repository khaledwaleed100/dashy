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
  let on = false, screen = false, until: number | null = null, timer: unknown = null, gen = 0, chain: Promise<unknown> = Promise.resolve();
  // One call at a time; a failed call must not block the next.
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

  const reset = () => { gen++; if (timer !== null) clearTimer(timer); timer = null; until = null; on = false; screen = false; };
  const arm = (minutes: number) => {
    if (timer !== null) clearTimer(timer);
    timer = null; until = null;
    if (minutes > 0) {
      const ms = minutes * 60_000;
      until = now() + ms;
      timer = setTimer(() => { timer = null; reset(); void source.hold(false, false).catch(() => {}); }, ms);
    }
  };
  const read = async (): Promise<PowerInfo> => {
    let g = gen, st = await source.state();
    // A timer firing during the read makes it stale: read again rather than report held-with-no-deadline.
    for (let i = 0; i < 3 && g !== gen; i++) { g = gen; st = await source.state(); }
    if (on && !st.holding) reset(); // helper restarted or lost it: nothing is held any more
    return { keepAwake: st.holding, screen: st.holding && st.screen, until: on && st.holding ? until : null, mode: st.mode };
  };
  return {
    get: () => serial(read),
    keepAwake: (a) => serial(async () => {
      if (typeof a.on !== 'boolean') throw new Error('Turn Keep awake on or off.');
      if (a.minutes !== undefined && a.minutes !== 0 && a.minutes !== 60 && a.minutes !== 120) throw new Error(BAD_MINUTES);
      if (!a.on) {
        reset(); // hub state is cleared even if the release fails
        await source.hold(false, false); // always release: the helper may still hold after a failed deadline release
        return read();
      }
      // A stale Keep-screen-on tap (no length, hub already off) must not start an open-ended hold; the phone's switch always sends minutes.
      if (!on && a.minutes === undefined && a.screen !== undefined) return read();
      const wasOn = on, wantScreen = a.screen ?? (on ? screen : false);
      try { await source.hold(true, wantScreen); } catch (e) {
        if (!wasOn) {
          reset();
          // A timed-out request may still be queued in the helper and run later; the helper is FIFO, so this release lands after it.
          void source.hold(false, false).catch(() => {});
        } // while on, keep the previous deadline
        throw e;
      }
      if (!wasOn || a.minutes !== undefined) arm(a.minutes ?? 0);
      on = true; screen = wantScreen;
      return read();
    }),
    async setMode(mode) {
      const m = await source.setMode(mode);
      if (m === null) throw new Error("This laptop doesn't allow changing the power mode from here.");
      return serial(read);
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
