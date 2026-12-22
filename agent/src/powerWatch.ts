// Runs the watcher (powerWatchScript.ts) for as long as the agent runs, and keeps what it last said about the battery.
// If it stops (a crash, no PowerShell, a policy that forbids it) one line is logged, it is tried again, and
// everything else carries on.
// UNVERIFIED on real hardware: tested here with a fixture process standing in for powershell.exe.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { POWER_PS1 } from './powerWatchScript.ts';
import type { SpawnFn } from './windowsScreen.ts';

export type PowerEvent = 'sleep' | 'resume' | 'shutdown';

const RETRY = [5_000, 30_000, 300_000]; // the last one repeats
const HEALTHY = 10 * 60_000; // a run this long starts the delays over
const STALE = 3 * 60_000; // a battery line is due every 60 s
const GOING_DOWN = 60_000; // after "shutdown": starting a program while Windows closes puts up error boxes
const MAX_LINE = 200;

export function createPowerWatch(o: {
  spawn?: SpawnFn; onEvent: (e: PowerEvent) => void; now?: () => number; log?: (m: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void;
}) {
  const { spawn = nodeSpawn as SpawnFn, onEvent, now = Date.now } = o;
  const log = o.log ?? ((m: string) => console.warn(`[${new Date().toLocaleTimeString()}] ${m}`));
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout));
  let running = false, child: ChildProcess | undefined, timer: unknown, failures = 0, complained = false;
  let shutdownAt: number | undefined;
  let battery: { percent: number | null; plugged: boolean; at: number } | null = null;

  const line = (text: string) => {
    if (text === 'sleep' || text === 'resume' || text === 'shutdown') {
      if (text === 'shutdown') shutdownAt = now();
      try { onEvent(text); } catch (e) { log(`could not act on "${text}": ${(e as Error)?.message ?? e}`); }
      return;
    }
    if (text === 'power unknown') { battery = null; return; }
    const m = /^power ([01]) (\d{1,3}|-)$/.exec(text);
    if (!m || Number(m[2]) > 100) return; // anything else (a warning, half a line) is not a value
    battery = { plugged: m[1] === '1', percent: m[2] === '-' ? null : Number(m[2]), at: now() };
  };

  const launch = () => {
    if (!running) return;
    const started = now();
    let mine: ChildProcess | undefined, over = false, rest = '', tooLong = false;
    const gone = () => {
      if (over) return;
      over = true;
      if (!running || child !== mine) return;
      child = undefined;
      battery = null;
      if (shutdownAt !== undefined && now() - shutdownAt < GOING_DOWN) {
        shutdownAt = undefined;
        timer = setTimer(launch, GOING_DOWN); // Windows closing it is not a failure
        return;
      }
      if (now() - started >= HEALTHY) { failures = 0; complained = false; }
      if (!complained) log('The sleep and shutdown watcher stopped; Dashy will try again. Everything else keeps working.');
      complained = true;
      timer = setTimer(launch, RETRY[Math.min(failures++, RETRY.length - 1)]);
    };
    try {
      mine = child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', POWER_PS1],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      child = undefined;
      return gone();
    }
    mine.on('error', gone);
    mine.on('close', gone);
    mine.stdin?.on('error', () => {});
    mine.stdout?.on('data', (d: Buffer) => {
      if (!running || child !== mine) return;
      const parts = (rest + d.toString('latin1')).split('\n');
      rest = parts.pop()!;
      for (const part of parts) {
        if (!tooLong && part.length <= MAX_LINE) line(part.replace(/\r$/, ''));
        tooLong = false;
      }
      if (rest.length > MAX_LINE) { rest = ''; tooLong = true; }
    });
  };

  return {
    start(): void {
      if (running) return;
      running = true;
      launch();
    },
    stop(): void {
      running = false;
      battery = null;
      if (timer !== undefined) clearTimer(timer);
      const c = child;
      child = undefined;
      try { c?.stdin?.end(); c?.kill(); } catch { /* already gone */ }
    },
    // What Windows last said, or null: not yet, too long ago, or the watcher is down. percent null = no battery.
    power(): { percent: number | null; plugged: boolean } | null {
      if (!battery) return null;
      const age = now() - battery.at;
      return age >= 0 && age <= STALE ? { percent: battery.percent, plugged: battery.plugged } : null;
    },
  };
}
