// Decides on the laptop when the phone should be told something. Pure: readings, events and time come in.
import type { Reading } from './collect.ts';
import type { Alert, AlertKind, AlertSettings } from './protocol.ts';

export type { Alert, AlertKind, AlertSettings };

const HOT_FOR = 30_000, JITTER = 1_000; // timers drift: a reading 29.99 s after the first still counts
const GAP = 45_000, GAP_SAVING = 90_000; // a longer silence is not "hot all along"
const AGAIN = 10 * 60_000, TWIN = 30_000, OWN = 60_000, TEST_EVERY = 5_000;
const FRESH = 2 * 60_000, TOP_WAIT = 6_000; // how old a program name or a temperature may be
const KEEP = 20, MISSED = 10 * 60_000;
const RANGE = { hot: [70, 105], low: [5, 50], charged: [60, 100] } as const;
const KINDS = ['hot', 'low', 'charged', 'power'] as const;

const defaults = (): AlertSettings => ({ hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: true, limit: 100 }, power: { on: true } });

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);
const allowed = (kind: keyof typeof RANGE, v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= RANGE[kind][0] && (v as number) <= RANGE[kind][1];

// Applies what is valid in v on top of the defaults or `onto`. strict: anything invalid refuses the lot.
function merge(onto: AlertSettings, v: unknown, strict: boolean): AlertSettings {
  const refuse = () => { if (strict) throw new Error("That limit isn't allowed."); };
  const out = structuredClone(onto);
  if (!isObject(v)) { refuse(); return out; }
  for (const kind of KINDS) {
    const part = own(v, kind);
    if (part === undefined) continue;
    if (!isObject(part)) { refuse(); continue; }
    const on = own(part, 'on');
    if (typeof on === 'boolean') out[kind].on = on;
    else if (on !== undefined) refuse();
    if (kind === 'power') continue;
    const limit = own(part, 'limit');
    if (allowed(kind, limit)) out[kind].limit = limit;
    else if (limit !== undefined) refuse();
  }
  return out;
}

// config.json may have been edited by hand: each damaged value becomes its default.
export const readAlertSettings = (v: unknown): AlertSettings => merge(defaults(), v, false);

export type AlertDeps = {
  settings?: unknown;
  saveSettings: (s: AlertSettings) => void; // throws when it couldn't
  name: string; // the laptop's, for the test alert
  startId: number; // start time in ms, so numbers keep rising across restarts
  now?: () => number;
  topProgram?: () => Promise<string | null>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

type Part = 'cpu' | 'gpu';
type HotState = { armed: boolean; since: number | null; last: number };
const freshHot = (): HotState => ({ armed: true, since: null, last: 0 });

export function createAlerts(deps: AlertDeps) {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const clearTimer = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  let settings = readAlertSettings(deps.settings);

  const listeners = new Set<(a: Alert) => void>(), kept: Alert[] = [];
  let id = deps.startId;
  const sentAt: Partial<Record<AlertKind, number>> = {}; // for the 10-minute rule
  const twinAt: Partial<Record<AlertKind, number>> = {}; // sleep and shutdown, which resume doesn't clear
  // false when the clock has jumped back: better one alert too many than silent for hours
  const within = (at: number | undefined, ms: number) => at !== undefined && now() - at >= 0 && now() - at < ms;

  const hot: Record<Part, HotState> = { cpu: freshHot(), gpu: freshHot() };
  let lowArmed = true;
  let chargedArmed = true, chargedFresh = true; // fresh: not yet judged, so already full is not news
  let ownAt: number | undefined;
  let top: { name: string; at: number } | null = null;
  const tempAt: Partial<Record<Part, number>> = {};
  let hotRun = 0; // changes when the hot settings do, so an alert still waiting for a name is dropped

  const emit = (kind: AlertKind, title: string, text: string) => {
    const a: Alert = { id: ++id, at: now(), kind, title, text };
    kept.push(a);
    if (kept.length > KEEP) kept.shift();
    for (const fn of listeners) {
      try { fn(a); } catch (e) { console.warn(`[${new Date().toLocaleTimeString()}] could not send an alert: ${(e as Error)?.message ?? e}`); }
    }
  };
  // Marks the kind as sent, unless one went out too recently.
  const claim = (kind: AlertKind) => {
    if (within(sentAt[kind], AGAIN)) return false;
    sentAt[kind] = now();
    return true;
  };

  // The name only if it is recent; else ask once, and go without after TOP_WAIT.
  const busiest = (give: (name: string | null) => void) => {
    if (top && within(top.at, FRESH + 1)) return give(top.name);
    if (!deps.topProgram) return give(null);
    let done = false;
    const finish = (name: string | null) => {
      if (done) return;
      done = true;
      clearTimer(limit);
      give(name);
    };
    const limit = setTimer(() => finish(null), TOP_WAIT);
    Promise.resolve().then(deps.topProgram).then((name) => {
      if (name) top = { name, at: now() };
      finish(name);
    }, () => finish(null));
  };

  const heat = (r: Reading) => {
    const limit = settings.hot.limit;
    // Readings come half as often when on battery with no phone open.
    const gap = r.battery?.plugged === false ? GAP_SAVING : GAP;
    const temps: Record<Part, number | null> = { cpu: r.cpuTemp, gpu: r.gpuTemp };
    let sustained = false;
    const over: { part: Part; temp: number }[] = [];
    for (const part of ['cpu', 'gpu'] as const) {
      const s = hot[part], v = temps[part];
      const temp = typeof v === 'number' && Number.isFinite(v) ? v : null;
      if (temp !== null) tempAt[part] = now();
      if (temp === null || temp < limit) {
        s.since = null;
        if (temp !== null && temp <= limit - 5) s.armed = true;
        continue;
      }
      if (s.since === null || r.t - s.last > gap || r.t < s.last) s.since = r.t;
      s.last = r.t;
      over.push({ part, temp });
      if (s.armed && r.t - s.since >= HOT_FOR - JITTER) sustained = true;
    }
    if (!settings.hot.on || !sustained || !claim('hot')) return;
    for (const o of over) hot[o.part].armed = false;
    const worst = over.sort((a, b) => b.temp - a.temp)[0];
    const what = `${worst.part === 'cpu' ? 'Processor' : 'Graphics card'} at ${Math.round(worst.temp)} °C.`;
    const mine = hotRun;
    busiest((name) => {
      if (mine === hotRun) emit('hot', 'Laptop is hot', name ? `${what} Busiest: ${name}.` : what);
    });
  };

  const power = (b: Reading['battery']) => {
    if (!b || b.plugged === null) return; // unknown: neither fires nor re-arms
    const { percent, plugged } = b;
    const low = settings.low.limit, full = settings.charged.limit;

    if (plugged || percent >= low + 5) lowArmed = true;
    if (settings.low.on && lowArmed && !plugged && percent <= low && claim('low')) {
      lowArmed = false;
      emit('low', 'Laptop battery low', `${percent}% left.`);
    }

    if (!plugged || percent <= full - 5) chargedArmed = true;
    if (chargedFresh && plugged && percent >= full) chargedArmed = false;
    chargedFresh = false;
    if (settings.charged.on && chargedArmed && plugged && percent >= full && claim('charged')) {
      chargedArmed = false;
      emit('charged', 'Laptop charged', `${percent}%.`);
    }
  };

  // Forget what has happened for one setting, as if just started.
  const startOver = (kind: (typeof KINDS)[number]) => {
    if (kind === 'power') {
      for (const k of ['sleep', 'shutdown'] as const) { delete sentAt[k]; delete twinAt[k]; }
      return;
    }
    delete sentAt[kind];
    if (kind === 'hot') { hot.cpu = freshHot(); hot.gpu = freshHot(); hotRun++; }
    else if (kind === 'low') lowArmed = true;
    else { chargedArmed = true; chargedFresh = true; }
  };

  return {
    reading(r: Reading, program: string | null): void {
      if (program) top = { name: program, at: now() };
      heat(r);
      power(r.battery);
    },

    event(k: 'sleep' | 'shutdown' | 'resume'): void {
      if (k === 'resume') {
        for (const s of [hot.cpu, hot.gpu]) s.since = null;
        delete sentAt.sleep;
        delete sentAt.shutdown;
        return;
      }
      if (!settings.power.on || within(ownAt, OWN) || within(twinAt[k], TWIN) || !claim(k)) return;
      twinAt[k] = now();
      emit(k, k === 'sleep' ? 'Laptop is going to sleep.' : 'Laptop is shutting down.', '');
    },

    // The owner has just asked for sleep or shutdown from the phone: no need to tell them.
    ownPowerAction(): void { ownAt = now(); },

    test(): void {
      if (within(sentAt.test, TEST_EVERY)) return;
      sentAt.test = now();
      emit('test', 'Test alert', `Alerts from ${deps.name} reach this phone.`);
    },

    missed(since: number): Alert[] {
      return kept.filter((a) => a.id > since && now() - a.at < MISSED);
    },

    get(): { settings: AlertSettings; temps: boolean; cpuTemp: boolean; gpuTemp: boolean } {
      const cpuTemp = within(tempAt.cpu, FRESH + 1), gpuTemp = within(tempAt.gpu, FRESH + 1);
      return { settings: structuredClone(settings), temps: cpuTemp || gpuTemp, cpuTemp, gpuTemp };
    },

    set(patch: unknown): AlertSettings {
      const next = merge(settings, patch, true);
      try {
        deps.saveSettings(structuredClone(next));
      } catch (e) {
        console.warn(`[${new Date().toLocaleTimeString()}] could not save the alert settings: ${(e as Error)?.message ?? e}`);
        throw new Error("Couldn't save the alert settings.");
      }
      const changed = KINDS.filter((k) => JSON.stringify(next[k]) !== JSON.stringify(settings[k]));
      settings = next;
      changed.forEach(startOver);
      return structuredClone(settings);
    },

    onAlert(fn: (a: Alert) => void): void { listeners.add(fn); },
  };
}

export type Alerts = ReturnType<typeof createAlerts>;
