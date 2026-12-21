import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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

export async function connectBrowser(exe: string, profileDir: string, launch = true, port = 9222): Promise<Cdp> {
  let ws = await pageSocket(port);
  if (!ws && !launch) throw new Error('NOT_RUNNING');
  if (!ws) {
    spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--new-window', 'https://www.youtube.com'], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 25 && !ws; i++) { await new Promise((r) => setTimeout(r, 400)); ws = await pageSocket(port); }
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
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
    const url = ((await r.json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl;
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
