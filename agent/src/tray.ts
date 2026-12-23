// Keeps the icon beside the clock (trayScript.ts) running. If it can't, one line is logged and everything else
// carries on: starting Dashy again still opens the window, and Settings has Quit.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { TRAY_PS1 } from './trayScript.ts';
import type { SpawnFn } from './windowsScreen.ts';

export type TrayCommand = 'open' | 'pair' | 'quit';
export type Tray = { start(): void; balloon(text: string): boolean; stop(): Promise<void> };

const RESTARTS = 3, AGAIN = 2000, STUCK = 1000, MAX_LINE = 200;

export function createTray(o: {
  icon: string; onCommand: (c: TrayCommand) => void; spawn?: SpawnFn; log?: (m: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
}): Tray {
  const { spawn = nodeSpawn as SpawnFn, onCommand } = o;
  const log = o.log ?? ((m: string) => console.warn(`[${new Date().toLocaleTimeString()}] ${m}`));
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  let running = false, ready = false, restarts = 0, child: ChildProcess | undefined;

  const launch = () => {
    if (!running) return;
    let mine: ChildProcess | undefined, over = false, rest = '';
    const gone = () => {
      if (over) return;
      over = true;
      if (!running || child !== mine) return;
      child = undefined;
      ready = false;
      if (restarts >= RESTARTS) return log('The icon beside the clock could not be shown. Start Dashy again to see its window.');
      if (restarts++ === 0) log('The icon beside the clock stopped; Dashy will try again.');
      setTimer(launch, AGAIN);
    };
    try {
      mine = child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', TRAY_PS1],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      child = undefined;
      return gone();
    }
    mine.on('error', gone);
    mine.on('close', gone);
    mine.stdin?.on('error', () => {});
    mine.stdin?.write(`icon ${o.icon}\n`);
    mine.stdout?.on('data', (d: Buffer) => {
      if (!running || child !== mine) return;
      const parts = (rest + d.toString('latin1')).split('\n');
      rest = parts.pop()!.slice(-MAX_LINE);
      for (const part of parts) {
        const line = part.replace(/\r$/, '');
        if (line === 'ready') ready = true;
        else if (line === 'open' || line === 'pair' || line === 'quit') onCommand(line);
      }
    });
  };

  return {
    start() {
      if (running) return;
      running = true;
      launch();
    },
    // false: there is no icon to say it from.
    balloon(text) {
      if (!ready || !child?.stdin) return false;
      child.stdin.write(`balloon ${text.replace(/[\r\n]+/g, ' ')}\n`);
      return true;
    },
    // Closing stdin lets the helper take its icon away; a killed one would leave a ghost until the mouse passed over it.
    stop() {
      running = false;
      ready = false;
      const c = child;
      child = undefined;
      if (!c) return Promise.resolve();
      return new Promise<void>((done) => {
        c.on('close', () => done());
        c.on('error', () => done());
        setTimer(() => { try { c.kill(); } catch { /* already gone */ } done(); }, STUCK);
        c.stdin?.end();
      });
    },
  };
}
