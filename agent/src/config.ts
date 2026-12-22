import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import { isBrowserId, type BrowserId } from './browsers.ts';
import { readAlertSettings } from './alerts.ts';
import type { AlertSettings } from './protocol.ts';

export type Config = { token: string; port: number; browser?: BrowserId; alerts?: AlertSettings };

export type ConfigDeps = { read?: (file: string) => string; sleep?: (ms: number) => void };

const LOCKED = ['EBUSY', 'EPERM', 'EACCES']; // held by another program (antivirus, a sync tool), not damaged
const TRIES = 5, TRY_AGAIN = 200;
const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// null when there is no file. A locked one is tried again, then stops Dashy: making a new token would unpair every phone.
function readText(file: string, { read = (f) => readFileSync(f, 'utf8'), sleep = pause }: ConfigDeps): string | null {
  for (let i = 1; existsSync(file); i++) {
    try { return read(file); } catch (e) {
      if (!LOCKED.includes((e as NodeJS.ErrnoException).code ?? '')) return '';
      if (i >= TRIES) throw new Error(`Dashy can't read ${basename(file)} (${(e as NodeJS.ErrnoException).code}). Close that program and start Dashy again.`);
      sleep(TRY_AGAIN);
    }
  }
  return null;
}

// null when the file is missing, or isn't a whole config. What's in it (the token) is never printed.
function readConfig(file: string, deps: ConfigDeps): Config | null {
  const text = readText(file, deps);
  if (text === null) return null;
  try {
    const c = JSON.parse(text.replace(/^\uFEFF/, '')); // Notepad adds a BOM
    if (typeof c.token !== 'string' || !Number.isInteger(c.port)) return null;
    const { browser, alerts, ...rest } = c;
    return { ...rest, ...(isBrowserId(browser) ? { browser } : {}), ...(alerts === undefined ? {} : { alerts: readAlertSettings(alerts) }) };
  } catch { return null; }
}

// Moves a damaged file aside, to at most 3 names. The first one kept is never written over.
function setAside(dir: string, file: string): string {
  const [first, second, third] = ['config.bad.json', 'config.bad-2.json', 'config.bad-3.json'].map((n) => join(dir, n));
  let to = [first, second, third].find((p) => !existsSync(p));
  if (!to) {
    renameSync(third, second);
    to = third;
  }
  renameSync(file, to);
  return basename(to);
}

export function loadOrCreateConfig(dir: string, deps: ConfigDeps = {}): Config {
  const file = join(dir, 'config.json');
  const found = readConfig(file, deps);
  if (found) return found;
  const damaged = existsSync(file) ? setAside(dir, file) : null;
  const spare = readConfig(`${file}.tmp`, deps); // a save that got as far as the temporary file
  if (spare) {
    renameSync(`${file}.tmp`, file);
    console.warn(damaged ? `config.json was damaged; it is kept as ${damaged}, and the last saved copy is used.` : 'config.json was missing; the last saved copy is used.');
    return spare;
  }
  if (damaged) console.warn(`config.json was damaged; it is kept as ${damaged}. Phones need pairing again.`);
  const c: Config = { token: randomBytes(16).toString('hex'), port: 8787 };
  saveConfig(dir, c);
  return c;
}

export function saveConfig(dir: string, c: Config): void {
  mkdirSync(dir, { recursive: true });
  // Written whole, flushed, then renamed over: a write that fails half-way must not lose the pairing token.
  const file = join(dir, 'config.json');
  const fd = openSync(`${file}.tmp`, 'w');
  try {
    writeFileSync(fd, JSON.stringify(c, null, 2));
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(`${file}.tmp`, file);
}
