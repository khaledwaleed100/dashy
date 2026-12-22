import type { Reading } from './collect.ts';

// The one source of readings while the agent runs, phone or no phone. History and alerts subscribe to it.
export type ReadingListener = (r: Reading, top: string | null) => unknown;

export type RecorderDeps = {
  light: (o: { gpu: boolean }) => Promise<Reading>;
  topProgram: () => Promise<string | null>;
  phones: () => number;
  now: () => number; // for cadence only, so it must never jump: the readings carry their own wall-clock time
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

const EVERY = 15_000, EVERY_SAVING = 30_000; // saving: on battery with no phone open
const BUSY = 50, TOP_EVERY = 60_000, TOP_EARLY = 1_000, HANG = 20_000; // TOP_EARLY: a timer is never exactly on time

export function createRecorder(deps: Pick<RecorderDeps, 'light' | 'topProgram' | 'phones'> & Partial<RecorderDeps>) {
  const d: RecorderDeps = {
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
    clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
    ...deps,
  };
  const listeners = new Set<ReadingListener>(), complained = new Set<unknown>(), hung = new Set<unknown>();
  let run = 0, running = false, timer: unknown, onBattery = false, lookedUp = -Infinity;

  const complain = (who: unknown, what: string, e: unknown) => {
    if (complained.has(who)) return;
    complained.add(who);
    console.warn(`[${new Date().toLocaleTimeString()}] ${what}: ${(e as Error)?.message ?? e}`);
  };

  // undefined when fn fails or takes too long: a hung reading must not stop the later ones
  const attempt = <T>(fn: () => Promise<T>) => new Promise<T | undefined>((resolve) => {
    let abandoned = false;
    const limit = d.setTimer(() => {
      abandoned = true;
      if (!hung.has(fn)) console.warn(`[${new Date().toLocaleTimeString()}] a reading did not answer in ${HANG / 1000} s and was skipped`);
      hung.add(fn);
      resolve(undefined);
    }, HANG);
    const answered = () => { d.clearTimer(limit); if (!abandoned) hung.delete(fn); }; // a late answer is no recovery
    Promise.resolve().then(fn).then(
      (v) => { answered(); resolve(v); },
      (e) => { answered(); complain(fn, 'could not take a reading', e); resolve(undefined); },
    );
  });
  const light = () => d.light({ gpu: !saving() });
  const top = () => d.topProgram();
  const saving = () => onBattery && d.phones() === 0;

  const emit = (r: Reading, program: string | null) => {
    for (const fn of listeners) {
      const failed = (e: unknown) => complain(fn, 'a reading could not be used', e);
      try {
        const out = fn(r, program) as PromiseLike<unknown> | undefined;
        if (typeof out?.then === 'function') out.then(undefined, failed);
      } catch (e) { failed(e); }
    }
  };

  // One chain of timers, so readings never overlap and a long pause brings one reading, not a burst.
  const tick = async (mine: number) => {
    const started = d.now();
    const r = await attempt(light);
    if (mine !== run) return;
    if (r) {
      onBattery = r.battery ? !r.battery.plugged : false;
      let program: string | null = null;
      // stamped with the reading's start: how long light() takes must not push the next lookup back a reading
      if (r.cpu >= BUSY && started - lookedUp >= TOP_EVERY - TOP_EARLY) {
        lookedUp = started;
        program = (await attempt(top)) ?? null;
        if (mine !== run) return;
      }
      emit(r, program);
    }
    const every = saving() ? EVERY_SAVING : EVERY, took = d.now() - started;
    timer = d.setTimer(() => void tick(mine), took < every ? every - took : every);
  };

  return {
    onReading(fn: ReadingListener): void { listeners.add(fn); },
    start(): void {
      if (running) return;
      running = true;
      void tick(++run);
    },
    stop(): void {
      running = false;
      run++;
      d.clearTimer(timer);
    },
  };
}
