// Decides on the laptop when the phone should be told something. Pure: readings, events and time come in.
import type { Reading } from './collect.ts';
import type { Alert, AlertKind, AlertSettings } from './protocol.ts';

export type { Alert, AlertKind, AlertSettings };

const HOT_FOR = 30_000, JITTER = 1_000; // timers drift: a reading 29.99 s after the first still counts
const GAP = 45_000, GAP_SAVING = 90_000; // a longer silence is not "hot all along"
const SLEPT = 10 * 60_000; // a silence this long, by the wall clock, was a sleep
const LOW_TOLD = 60 * 60_000; // after a restart, an older "battery low" is said again
const AGAIN = 10 * 60_000, OWN = 60_000, TEST_EVERY = 5_000;
const FRESH = 2 * 60_000, TOP_WAIT = 6_000; // how old a program name or a temperature may be
const KEEP = 20, MISSED = 30 * 60_000; // a phone may only try again every 15 to 26 minutes
const GOING = 2 * 60_000; // how long "going to sleep" or "shutting down" may still be true while readings arrive
const FORGET = 12 * 3_600_000; // a saved state this old silences nothing
const RESAVE = 10 * 60_000; // saved again this often, so a long quiet run doesn't look old
const RANGE = { hot: [70, 105], low: [5, 50], charged: [60, 100] } as const;
const KINDS = ['hot', 'low', 'charged', 'power', 'hidden'] as const;

const defaults = (): AlertSettings => ({ hot: { on: true, limit: 90 }, low: { on: true, limit: 20 }, charged: { on: true, limit: 100 }, power: { on: true }, hidden: { on: true } });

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
    if (kind === 'power' || kind === 'hidden') continue;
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
  state?: unknown; // what saveState was last given, as read back from disk
  saveState?: (s: AlertState) => void; // must not block
  now?: () => number;
  mono?: () => number; // never jumps: ages the missed alerts
  topProgram?: () => Promise<string | null>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

type Part = 'cpu' | 'gpu';
type Streak = { since: number | null; last: number };
const noStreak = (): Streak => ({ since: null, last: 0 });
const PARTS = ['cpu', 'gpu'] as const;

export type AlertState = {
  v: 1; savedAt: number; lastId: number; settings: AlertSettings;
  sent: Partial<Record<AlertKind, number>>; fired: Record<Part, boolean>; lowArmed: boolean; kept: Alert[];
};

const SENT: Record<(typeof KINDS)[number], AlertKind[]> = { hot: ['hot'], low: ['low'], charged: ['charged'], power: ['sleep', 'shutdown'], hidden: ['hidden'] };
const isAlert = (a: unknown): a is Alert => isObject(a) && Number.isSafeInteger(a.id) && Number.isFinite(a.at)
  && ['hot', 'low', 'charged', 'sleep', 'shutdown', 'test', 'hidden'].includes(a.kind as string)
  && typeof a.title === 'string' && a.title.length <= 500 && typeof a.text === 'string' && a.text.length <= 500;

export function createAlerts(deps: AlertDeps) {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const clearTimer = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  let settings = readAlertSettings(deps.settings);

  const mono = deps.mono ?? (() => performance.now());

  const listeners = new Set<(a: Alert) => void>(), kept: { a: Alert; seen: number }[] = [];
  let id = deps.startId;
  // false when the clock has jumped back: better one alert too many than silent for hours
  const within = (at: number | undefined, ms: number) => at !== undefined && now() - at >= 0 && now() - at < ms;

  // For the 10-minute rule. sentAt (wall clock) is what gets saved; sentRun is the same moment on `elapsed`,
  // which within a run moves by whichever clock moved more: the monotonic one when the wall clock is set
  // back, the wall clock over a sleep that the monotonic one did not count.
  const sentAt: Partial<Record<AlertKind, number>> = {}, sentRun: Partial<Record<AlertKind, number>> = {};
  let lastWall = now(), lastMono = mono(), run = 0;
  const elapsed = () => {
    const wall = now(), steady = mono();
    run += Math.max(0, wall - lastWall, steady - lastMono);
    lastWall = wall;
    lastMono = steady;
    return run;
  };

  const streak: Record<Part, Streak> = { cpu: noStreak(), gpu: noStreak() };
  // Heat comes in episodes, which end when every readable part is 5 below. Within one, each part alerts once.
  const fired: Record<Part, boolean> = { cpu: false, gpu: false };
  const readAt: Partial<Record<Part, number>> = {}; // when a part that alerted was last read, or restored
  let unsent: { fired: Record<Part, boolean>; at: number | undefined } | null = null; // heat, while its name is awaited
  let lowArmed = true;
  let chargedArmed = true, chargedFresh = true; // fresh: not yet judged, so already full is not news
  let ownAction: { at: number } | undefined; // the owner's last sleep or shutdown from the phone
  let top: { name: string; at: number } | null = null;
  const tempAt: Partial<Record<Part, number>> = {};
  let hotRun = 0; // changes when the hot settings do, so an alert still waiting for a name is dropped

  // What an earlier run left behind.
  const old: Record<string, unknown> = isObject(deps.state) && deps.state.v === 1 ? deps.state : {};
  if (Number.isSafeInteger(old.lastId) && (old.lastId as number) < 2 ** 52) id = Math.max(id, old.lastId as number);
  if (Array.isArray(old.kept)) {
    // "shutting down" from an earlier run is stale: here we are again
    for (const a of old.kept.filter(isAlert).filter((a) => a.kind !== 'shutdown').slice(-KEEP)) kept.push({ a, seen: mono() - Math.max(0, now() - a.at) });
  }
  if (Number.isFinite(old.savedAt) && Math.abs(now() - (old.savedAt as number)) <= FORGET) {
    const was = readAlertSettings(old.settings), sent = isObject(old.sent) ? old.sent : {};
    for (const kind of KINDS) {
      if (JSON.stringify(was[kind]) !== JSON.stringify(settings[kind])) continue; // changed meanwhile: start afresh
      for (const k of SENT[kind]) {
        if (!Number.isFinite(sent[k])) continue;
        const at = (sentAt[k] = sent[k] as number);
        if (now() >= at) sentRun[k] = run - (now() - at);
      }
      if (kind === 'hot' && isObject(old.fired)) for (const p of PARTS) if (old.fired[p] === true) { fired[p] = true; readAt[p] = now(); }
      if (kind === 'low' && old.lowArmed === false && within(sentAt.low, LOW_TOLD)) lowArmed = false;
    }
  }

  let saved = '', savedAt = -Infinity;
  const persist = () => {
    if (!deps.saveState) return;
    const sent = { ...sentAt };
    delete sent.test;
    if (unsent) { if (unsent.at === undefined) delete sent.hot; else sent.hot = unsent.at; }
    const s = { lastId: id, settings, sent, fired: unsent?.fired ?? fired, lowArmed, kept: kept.map((k) => k.a) };
    const json = JSON.stringify(s);
    if (json === saved && now() >= savedAt && now() - savedAt < RESAVE) return;
    try {
      deps.saveState(structuredClone({ v: 1, savedAt: now(), ...s }));
      saved = json;
      savedAt = now();
    } catch (e) { console.warn(`[${new Date().toLocaleTimeString()}] could not save what the alerts remember: ${(e as Error)?.message ?? e}`); }
  };

  const emit = (kind: AlertKind, title: string, text: string, name?: string) => {
    const a: Alert = { id: ++id, at: now(), kind, title, text, ...(name === undefined ? {} : { name }) };
    kept.push({ a, seen: mono() });
    if (kept.length > KEEP) kept.shift();
    for (const fn of listeners) {
      try { fn(a); } catch (e) { console.warn(`[${new Date().toLocaleTimeString()}] could not send an alert: ${(e as Error)?.message ?? e}`); }
    }
    persist();
  };
  // Marks the kind as sent, unless one went out too recently.
  const claim = (kind: AlertKind) => {
    const t = elapsed(), last = sentRun[kind];
    if (last !== undefined && t - last < AGAIN) return false;
    sentRun[kind] = t;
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
    const ready: { part: Part; temp: number }[] = [], readable: number[] = [];
    for (const part of PARTS) {
      const s = streak[part], v = temps[part];
      const temp = typeof v === 'number' && Number.isFinite(v) ? v : null;
      if (temp !== null) {
        tempAt[part] = readAt[part] = now();
        readable.push(temp);
      }
      if (temp === null || temp < limit) { s.since = null; continue; }
      if (s.since === null || r.t - s.last > gap || r.t < s.last) s.since = r.t;
      s.last = r.t;
      if (!fired[part] && r.t - s.since >= HOT_FOR - JITTER) ready.push({ part, temp });
    }
    // A failed reading is not a cool one: a part that alerted and was read lately must be seen to cool.
    const unseen = PARTS.some((p) => fired[p] && !Number.isFinite(temps[p]) && within(readAt[p], FRESH + 1));
    if (readable.length && !unseen && readable.every((t) => t <= limit - 5)) endEpisode();
    if (!settings.hot.on || !ready.length) return;
    const before = { fired: { ...fired }, at: sentAt.hot };
    if (!claim('hot')) return;
    unsent = before;
    for (const o of ready) fired[o.part] = true;
    const worst = ready.sort((a, b) => b.temp - a.temp)[0];
    const what = `${worst.part === 'cpu' ? 'Processor' : 'Graphics card'} at ${Math.round(worst.temp)} °C.`;
    const mine = hotRun;
    busiest((name) => {
      if (mine !== hotRun) return;
      unsent = null;
      emit('hot', 'Laptop is hot', name ? `${what} Busiest: ${name.slice(0, 100)}.` : what);
    });
  };

  const power = (b: Reading['battery']) => {
    if (!b || b.plugged === null) return; // unknown: neither fires nor re-arms
    const { percent, plugged } = b;
    const low = settings.low.limit, full = settings.charged.limit;
    if (plugged) dropMissed('low'); // on the charger since: not worth telling a phone that comes back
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

  // Heat starts over: the next hot spell is a new episode.
  const endEpisode = () => {
    fired.cpu = fired.gpu = false;
    if (unsent) unsent.fired = { cpu: false, gpu: false };
  };
  // Takes a kind that is old news off the missed list.
  const dropMissed = (kind: AlertKind, olderThan = -Infinity) => {
    for (let i = kept.length - 1; i >= 0; i--) if (kept[i].a.kind === kind && now() - kept[i].a.at > olderThan) kept.splice(i, 1);
  };
  // By the wall clock: the monotonic one need not count the time asleep. Looked at on every reading and
  // on resume, whichever comes first after waking, and also when Windows announced neither.
  let seenAt: number | undefined;
  const awake = () => {
    elapsed(); // looked at often, so that a clock set back hides little of the time passed
    if (seenAt !== undefined && now() - seenAt > SLEPT) { endEpisode(); dropMissed('sleep'); }
    seenAt = now();
  };

  // Forget what has happened for one setting, as if just started.
  const startOver = (kind: (typeof KINDS)[number]) => {
    if (kind === 'power') {
      for (const k of SENT.power) { delete sentAt[k]; delete sentRun[k]; }
      return;
    }
    delete sentAt[kind];
    delete sentRun[kind];
    if (kind === 'hot') {
      for (const p of PARTS) { streak[p] = noStreak(); fired[p] = false; }
      unsent = null;
      hotRun++;
    }
    else if (kind === 'low') lowArmed = true;
    else if (kind === 'hidden') return;
    else { chargedArmed = true; chargedFresh = true; }
  };

  return {
    reading(r: Reading, program: string | null): void {
      awake();
      // A reading this long after proves it is awake: a cancelled shutdown, or a short sleep with no resume notice.
      for (const kind of ['sleep', 'shutdown'] as const) dropMissed(kind, GOING);
      if (program) top = { name: program, at: now() };
      heat(r);
      power(r.battery);
      persist();
    },

    event(k: 'sleep' | 'shutdown' | 'resume'): void {
      if (k === 'resume') {
        awake();
        for (const p of PARTS) streak[p].since = null;
        dropMissed('sleep'); // after waking, "going to sleep" is old news
        persist();
        return;
      }
      if (k === 'sleep') seenAt = now();
      if (!settings.power.on || within(ownAction?.at, OWN) || !claim(k)) return;
      emit(k, k === 'sleep' ? 'Laptop is going to sleep.' : 'Laptop is shutting down.', '');
    },

    // The owner has just asked for sleep or shutdown from the phone: no need to tell them.
    // Returns how to take it back, should the laptop refuse.
    ownPowerAction(): () => void {
      const before = ownAction, mine = (ownAction = { at: now() });
      return () => { if (ownAction === mine) ownAction = before; };
    },
    cancelOwnPowerAction(): void { ownAction = undefined; },

    // A program with no window that has been busy: hidden.ts decides when, this only says it.
    hidden(program: string, text: string): boolean {
      if (!settings.hidden.on) return false;
      emit('hidden', 'Worth a look', text, program.slice(0, 200));
      return true;
    },

    test(): void {
      if (within(sentAt.test, TEST_EVERY)) return;
      sentAt.test = now();
      emit('test', 'Test alert', `Alerts from ${deps.name} reach this phone.`);
    },

    missed(since: number): Alert[] {
      return kept.filter((k) => k.a.id > since && mono() - k.seen < MISSED).map((k) => k.a);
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
      persist();
      return structuredClone(settings);
    },

    onAlert(fn: (a: Alert) => void): void { listeners.add(fn); },
  };
}

export type Alerts = ReturnType<typeof createAlerts>;
