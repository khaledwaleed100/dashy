// The laptop window: an app window in Edge (or Chrome, Brave) on the page in ui/page. Only one at a time. Each page
// load names itself on every request, so an older window can be told to close and a closed one can say goodbye.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { FoundBrowser } from '../browsers.ts';
import { openBrowser } from './server.ts';

export function windowCommand(found: FoundBrowser[], url: string, agentDir: string): { exe: string; args: string[] } | null {
  const b = ['edge', 'chrome', 'brave'].map((id) => found.find((f) => f.id === id)).find((f) => f);
  return b ? { exe: b.exe, args: [`--app=${url}`, `--user-data-dir=${resolve(agentDir, 'window-profile')}`, '--window-size=1000,700', '--no-first-run'] } : null;
}

// url holds the key: it goes to the browser and nowhere else. No app window possible: the default browser.
export function openWindow(found: FoundBrowser[], url: string, agentDir: string): void {
  const c = windowCommand(found, url, agentDir);
  if (!c) return openBrowser(url);
  try {
    spawn(c.exe, c.args, { stdio: 'ignore', detached: true }).on('error', () => openBrowser(url)).unref();
  } catch { openBrowser(url); }
}

const WAIT = 2500; // a window in view asks every 2 s
const GONE = 3000; // a reload is back well within this
const TWICE = 3000; // a double click, or two starts at once

export function createWindows(o: {
  open: (page?: string) => void; onGone: () => void; now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void;
}) {
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  const windows = new Map<string, boolean>(); // id -> told to close
  let leaving = false, goneTimer: unknown, openedAt = -Infinity, opening: Promise<void> | null = null;
  let waiting: (() => void) | null = null;

  // Tells every window to close, and waits (not for long) until they have said goodbye.
  const closeAll = () => new Promise<void>((done) => {
    const open = [...windows].filter(([, closing]) => !closing || leaving);
    if (!open.length) return done();
    for (const [id] of open) windows.set(id, true);
    const finish = () => { waiting = null; clearTimer(h); done(); };
    const h = setTimer(finish, WAIT);
    waiting = () => { if (!open.some(([id]) => windows.has(id))) finish(); };
  });

  return {
    // A window asked for the state. true: it should close.
    seen(id: string): boolean {
      if (!id) return false;
      const closing = leaving || windows.get(id) === true;
      windows.set(id, closing);
      if (!closing) clearTimer(goneTimer);
      return closing;
    },
    bye(id: string): void {
      const closing = windows.get(id);
      if (closing === undefined) return;
      windows.delete(id);
      waiting?.();
      if (closing || leaving) return;
      openedAt = -Infinity;
      clearTimer(goneTimer);
      goneTimer = setTimer(() => { if (!leaving && ![...windows.values()].includes(false)) o.onGone(); }, GONE);
    },
    show(page?: string): Promise<void> {
      if (leaving) return Promise.resolve();
      if (opening) return opening;
      if (now() - openedAt < TWICE) return Promise.resolve();
      clearTimer(goneTimer);
      return (opening = closeAll().then(() => {
        opening = null;
        if (leaving) return;
        openedAt = now();
        o.open(page);
      }));
    },
    leave(): Promise<void> {
      leaving = true;
      clearTimer(goneTimer);
      return closeAll();
    },
  };
}
