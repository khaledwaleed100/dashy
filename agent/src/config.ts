import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { isBrowserId, type BrowserId } from './browsers.ts';
import { readAlertSettings } from './alerts.ts';
import type { AlertSettings } from './protocol.ts';

export type Config = { token: string; port: number; browser?: BrowserId; alerts?: AlertSettings };

// null when the file is missing, or isn't a whole config. What's in it (the token) is never printed.
function readConfig(file: string): Config | null {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); // Notepad adds a BOM
    if (typeof c.token !== 'string' || !Number.isInteger(c.port)) return null;
    const { browser, alerts, ...rest } = c;
    return { ...rest, ...(isBrowserId(browser) ? { browser } : {}), ...(alerts === undefined ? {} : { alerts: readAlertSettings(alerts) }) };
  } catch { return null; }
}

export function loadOrCreateConfig(dir: string): Config {
  const file = join(dir, 'config.json');
  const found = readConfig(file);
  if (found) return found;
  if (existsSync(file)) {
    renameSync(file, join(dir, 'config.bad.json')); // kept, never written over
    const spare = readConfig(`${file}.tmp`); // a save that got as far as the temporary file
    if (spare) {
      renameSync(`${file}.tmp`, file);
      console.warn('config.json was damaged; it is kept as config.bad.json, and the last saved copy is used.');
      return spare;
    }
    console.warn('config.json was damaged; it is kept as config.bad.json. Phones need pairing again.');
  }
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
