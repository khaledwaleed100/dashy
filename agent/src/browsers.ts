import { join } from 'node:path';
import type { Cdp } from './cdp.ts';

export type BrowserId = 'chrome' | 'edge' | 'brave' | 'opera' | 'vivaldi';
export const BROWSER_IDS: readonly BrowserId[] = ['chrome', 'edge', 'brave', 'opera', 'vivaldi'];
export const BROWSER_NAMES: Record<BrowserId, string> = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi' };
export const isBrowserId = (v: unknown): v is BrowserId => typeof v === 'string' && (BROWSER_IDS as readonly string[]).includes(v);

export type FoundBrowser = { id: BrowserId; name: string; exe: string };
type Env = Record<string, string | undefined>;

// UNVERIFIED on a real Windows laptop: install locations of each browser's executable.
const PATHS: Record<BrowserId, { base: 'ProgramFiles' | 'ProgramFiles(x86)' | 'LOCALAPPDATA'; rel: string }[]> = {
  chrome: [['ProgramFiles', 'Google/Chrome/Application/chrome.exe'], ['ProgramFiles(x86)', 'Google/Chrome/Application/chrome.exe'], ['LOCALAPPDATA', 'Google/Chrome/Application/chrome.exe']].map(([base, rel]) => ({ base: base as 'ProgramFiles', rel })),
  edge: [{ base: 'ProgramFiles', rel: 'Microsoft/Edge/Application/msedge.exe' }, { base: 'ProgramFiles(x86)', rel: 'Microsoft/Edge/Application/msedge.exe' }, { base: 'LOCALAPPDATA', rel: 'Microsoft/Edge/Application/msedge.exe' }],
  brave: [{ base: 'ProgramFiles', rel: 'BraveSoftware/Brave-Browser/Application/brave.exe' }, { base: 'ProgramFiles(x86)', rel: 'BraveSoftware/Brave-Browser/Application/brave.exe' }, { base: 'LOCALAPPDATA', rel: 'BraveSoftware/Brave-Browser/Application/brave.exe' }],
  opera: [{ base: 'LOCALAPPDATA', rel: 'Programs/Opera/opera.exe' }, { base: 'LOCALAPPDATA', rel: 'Opera/opera.exe' }, { base: 'ProgramFiles', rel: 'Opera/opera.exe' }, { base: 'ProgramFiles(x86)', rel: 'Opera/opera.exe' }],
  vivaldi: [{ base: 'LOCALAPPDATA', rel: 'Vivaldi/Application/vivaldi.exe' }, { base: 'ProgramFiles', rel: 'Vivaldi/Application/vivaldi.exe' }, { base: 'ProgramFiles(x86)', rel: 'Vivaldi/Application/vivaldi.exe' }],
};

export function findBrowsers(exists: (p: string) => boolean, env: Env): FoundBrowser[] {
  const out: FoundBrowser[] = [];
  for (const id of BROWSER_IDS) {
    const cands = PATHS[id].flatMap(({ base, rel }) => (env[base] ? [join(env[base]!, rel)] : []));
    if (id === 'chrome' && env.CHROME_PATH) cands.unshift(env.CHROME_PATH);
    const exe = cands.find((p) => exists(p));
    if (exe) out.push({ id, name: BROWSER_NAMES[id], exe });
  }
  return out;
}

export const profileDir = (agentDir: string, id: BrowserId): string => join(agentDir, id === 'chrome' ? 'chrome-profile' : `${id}-profile`);

export interface BrowserChoice {
  connect(launch: boolean): Promise<Cdp>;
  browsers(): Promise<{ id: BrowserId; name: string; current: boolean }[]>;
  setBrowser(id: BrowserId, drop: () => void): Promise<void>;
}

export function createBrowserChoice(o: {
  find: () => FoundBrowser[];
  saved: () => BrowserId | undefined;
  save: (id: BrowserId) => void;
  closeBrowser: () => Promise<void>;
  portBusy: () => Promise<boolean>;
  connectBrowser: (exe: string, profileDir: string, launch: boolean) => Promise<Cdp>;
  agentDir: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
}): BrowserChoice {
  const { now = Date.now, sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms)), waitMs = 5000 } = o;
  // Worst case for one switch: closeBrowser (up to ~2 s) + the port wait (waitMs = 5 s) + a final portBusy probe (~0.8 s) = about 8-9 s.
  let chosen: BrowserId | undefined = o.saved();
  let switching = false; // while true nothing may start a browser: it would be the OLD one coming back on the port
  let chain: Promise<unknown> = Promise.resolve(); // switches run one after another, in request order
  // The saved browser if still installed, else Chrome, else Edge (what Rabtix always did).
  const current = (found: FoundBrowser[]): FoundBrowser | undefined =>
    found.find((b) => b.id === chosen) ?? found.find((b) => b.id === 'chrome') ?? found.find((b) => b.id === 'edge');

  async function doSwitch(id: BrowserId, drop: () => void): Promise<void> {
    const found = o.find();
    const target = found.find((b) => b.id === id);
    if (!target) throw new Error("That browser isn't installed on this laptop.");
    const old = current(found);
    if (old?.id === id) return;
    switching = true;
    try {
      drop();
      await o.closeBrowser();
      const deadline = now() + waitMs;
      while (await o.portBusy()) {
        if (now() >= deadline) throw new Error(`Close the Rabtix window of ${old?.name ?? 'the old browser'} and try again.`);
        await sleep(250);
      }
      const before = chosen;
      chosen = id;
      try { o.save(id); } catch (e) {
        chosen = before;
        console.error('could not save the browser choice:', e);
        throw new Error("Couldn't save the browser choice.");
      }
    } finally { switching = false; }
  }

  return {
    async connect(launch) {
      if (switching) throw new Error(launch ? 'Switching browser… try again in a few seconds.' : 'NOT_RUNNING');
      const b = current(o.find());
      if (!b) throw new Error("Couldn't find Chrome or Edge on this laptop.");
      return o.connectBrowser(b.exe, profileDir(o.agentDir, b.id), launch);
    },
    async browsers() {
      const found = o.find(), cur = current(found);
      return found.map((b) => ({ id: b.id, name: b.name, current: b.id === cur?.id }));
    },
    setBrowser(id, drop) {
      const run = chain.then(() => doSwitch(id, drop));
      chain = run.catch(() => {});
      return run;
    },
  };
}
