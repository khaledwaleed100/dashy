import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { isBrowserId, type BrowserId } from './browsers.ts';
import { readAlertSettings } from './alerts.ts';
import type { AlertSettings } from './protocol.ts';

export type Config = { token: string; port: number; browser?: BrowserId; alerts?: AlertSettings };

export function loadOrCreateConfig(dir: string): Config {
  const file = join(dir, 'config.json');
  if (existsSync(file)) {
    try {
      const c = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof c.token === 'string' && Number.isInteger(c.port)) { const { browser, alerts, ...rest } = c;
        return { ...rest, ...(isBrowserId(browser) ? { browser } : {}), ...(alerts === undefined ? {} : { alerts: readAlertSettings(alerts) }) };
      }
    } catch {}
  }
  const c: Config = { token: randomBytes(16).toString('hex'), port: 8787 };
  saveConfig(dir, c);
  return c;
}

export function saveConfig(dir: string, c: Config): void {
  mkdirSync(dir, { recursive: true });
  // Written whole, then renamed over: a write that fails half-way must not lose the pairing token.
  const file = join(dir, 'config.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(c, null, 2));
  renameSync(`${file}.tmp`, file);
}
