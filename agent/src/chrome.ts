import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { findBrowsers } from './browsers.ts';
import { connectCdp, type Cdp } from './cdp.ts';

// UNVERIFIED on a real Windows laptop. Browsers refuse remote debugging on their default profile,
// so the agent uses its own profile folder per browser; signing in to Google there once is remembered.
export const findBrowser = (): string | null => findBrowsers(existsSync, process.env)[0]?.exe ?? null;

async function pageSocket(port: number): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(800) });
    const pages = ((await r.json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[]).filter((t) => t.type === 'page');
    return (pages.find((t) => t.url.includes('youtube.com')) ?? pages[0])?.webSocketDebuggerUrl ?? null;
  } catch {
    return null;
  }
}

// The address of the browser Dashy itself started in this run: only that one, or one a Dashy profile vouches for,
// is closed when Dashy quits.
let started: string | null = null;

async function browserSocket(port: number): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
    return ((await r.json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl ?? null;
  } catch { return null; }
}

export async function connectBrowser(exe: string, profileDir: string, launch = true, port = 9222): Promise<Cdp> {
  let ws = await pageSocket(port);
  if (!ws && !launch) throw new Error('NOT_RUNNING');
  if (!ws) {
    spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--new-window', 'https://www.youtube.com'], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 25 && !ws; i++) { await new Promise((r) => setTimeout(r, 400)); ws = await pageSocket(port); }
    if (ws) started = await browserSocket(port);
  }
  if (!ws) throw new Error('The browser did not start in time.');
  return connectCdp(ws);
}

// Whatever answers on the Dashy port is the Dashy browser. Only ever talks to 127.0.0.1:<port>.
export async function portBusy(port = 9222): Promise<boolean> {
  try { await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) }); return true; } catch { return false; }
}

export async function closeBrowser(port = 9222): Promise<void> {
  try {
    const url = await browserSocket(port);
    if (!url) return;
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(url, { perMessageDeflate: false });
      const done = () => { clearTimeout(timer); try { ws.terminate(); } catch { /* already gone */ } resolve(); };
      const timer = setTimeout(done, 2000);
      ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })));
      ws.on('close', done);
      ws.on('error', done);
    });
  } catch { /* nothing listening: nothing to close */ }
}

// For Quit. A browser from an earlier run of Dashy wrote its port and address into its Dashy profile folder
// (DevToolsActivePort); any other browser on the port is left alone.
export async function closeOwnBrowser(profileDirs: string[], port = 9222): Promise<void> {
  const url = await browserSocket(port);
  if (!url) return;
  const mine = url === started || profileDirs.some((dir) => {
    try {
      const [p, path] = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n');
      return Number(p) === port && new URL(url).pathname === path.trim();
    } catch { return false; }
  });
  if (mine) await closeBrowser(port);
}
