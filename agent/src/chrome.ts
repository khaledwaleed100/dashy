import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { connectCdp, type Cdp } from './cdp.ts';

// UNVERIFIED on a real Windows laptop. Chrome refuses remote debugging on its default profile,
// so the agent uses its own profile folder; signing in to Google there once is remembered.
const env = (k: string) => process.env[k] ?? '';
export const findBrowser = (): string | null =>
  [env('CHROME_PATH'),
    join(env('ProgramFiles'), 'Google/Chrome/Application/chrome.exe'),
    join(env('ProgramFiles(x86)'), 'Google/Chrome/Application/chrome.exe'),
    join(env('LOCALAPPDATA'), 'Google/Chrome/Application/chrome.exe'),
    join(env('ProgramFiles(x86)'), 'Microsoft/Edge/Application/msedge.exe'),
    join(env('ProgramFiles'), 'Microsoft/Edge/Application/msedge.exe'),
  ].find((p) => p && existsSync(p)) ?? null;

async function pageSocket(port: number): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(800) });
    const pages = ((await r.json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[]).filter((t) => t.type === 'page');
    return (pages.find((t) => t.url.includes('youtube.com')) ?? pages[0])?.webSocketDebuggerUrl ?? null;
  } catch {
    return null;
  }
}

export async function connectChrome(profileDir: string, launch = true, port = 9222): Promise<Cdp> {
  let ws = await pageSocket(port);
  if (!ws && !launch) throw new Error('NOT_RUNNING');
  if (!ws) {
    const exe = findBrowser();
    if (!exe) throw new Error("Couldn't find Chrome or Edge on this laptop.");
    spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--new-window', 'https://www.youtube.com'], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 25 && !ws; i++) { await new Promise((r) => setTimeout(r, 400)); ws = await pageSocket(port); }
  }
  if (!ws) throw new Error('Chrome did not start in time.');
  return connectCdp(ws);
}
