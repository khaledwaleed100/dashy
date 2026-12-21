import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { isBrowserId, type BrowserId } from './browsers.ts';

export type Config = { token: string; port: number; browser?: BrowserId };

export function loadOrCreateConfig(dir: string): Config {
  const file = join(dir, 'config.json');
  if (existsSync(file)) {
    try {
      const c = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof c.token === 'string' && Number.isInteger(c.port)) { const { browser, ...rest } = c; return { ...rest, ...(isBrowserId(browser) ? { browser } : {}) }; }
    } catch {}
  }
  const c: Config = { token: randomBytes(16).toString('hex'), port: 8787 };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(c, null, 2));
  return c;
}

export function saveConfig(dir: string, c: Config): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify(c, null, 2));
}
