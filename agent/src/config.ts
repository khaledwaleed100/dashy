import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, isAbsolute, join } from 'node:path';
import { isBrowserId, type BrowserId } from './browsers.ts';
import { readAlertSettings } from './alerts.ts';
import { readLook, type Look } from './look.ts';
import type { AlertSettings } from './protocol.ts';

export type Phone = { id: string; key: string; confirmed: boolean }; // confirmed: it has signed in with its own key

export type Config = { token: string; port: number; pairSecret: string; phones: Phone[]; browser?: BrowserId; alerts?: AlertSettings; windowHintShown?: boolean;
  receivedDir?: string; // where files from the phone go; unset = the usual folder
  look?: Look; widget?: { on: boolean; x?: number; y?: number }; recentCopies?: boolean;
  away?: { on: boolean; ask: boolean; secret: string }; // "Use away from home"; secret: this laptop's room on the relay
  relay?: string }; // another relay than the usual one

export type ConfigDeps = { read?: (file: string) => string; sleep?: (ms: number) => void; patient?: boolean }; // patient: at sign-in

const QUICK = { tries: 5, gap: 200 }, PATIENT = { tries: 25, gap: 500 }; // about 1 s, or 12 s while Windows is still starting
const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// null when there is no file. Any failure to read is tried again (antivirus, a sync tool, a file still to be
// downloaded), then stops Rabtix: making a new token would unpair every phone.
function readText(file: string, { read = (f) => readFileSync(f, 'utf8'), sleep = pause, patient }: ConfigDeps): string | null {
  const { tries, gap } = patient ? PATIENT : QUICK;
  for (let i = 1; ; i++) {
    try { return read(file); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? 'unknown error';
      if (i < tries) { sleep(gap); continue; }
      if (code === 'ENOENT' && !existsSync(file)) return null;
      throw new Error(`Rabtix couldn't read ${basename(file)} (${code}). Antivirus or a sync program such as OneDrive may be holding it. Wait a moment, then start Rabtix again.`);
    }
  }
}

const isSecret = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const newSecret = () => randomBytes(32).toString('hex');
const readPhones = (v: unknown): Phone[] => (Array.isArray(v) ? v : []).flatMap((p) =>
  typeof p?.id === 'string' && /^[0-9a-f]{12}$/.test(p.id) && isSecret(p.key) ? [{ id: p.id, key: p.key, confirmed: p.confirmed === true }] : []);

// null when there is no file, 'damaged' when what was read isn't a config. What's in it (the token) is never printed.
function readConfig(file: string, deps: ConfigDeps): (Config & { fresh?: boolean }) | 'damaged' | null {
  const text = readText(file, deps);
  if (text === null) return null;
  try {
    const c = JSON.parse(text.replace(/^\uFEFF/, '')); // Notepad adds a BOM
    if (typeof c.token !== 'string' || !c.token) return 'damaged';
    const { browser, alerts, port, receivedDir, look, widget, recentCopies, pairSecret, phones, away, relay, ...rest } = c;
    return {
      ...rest, // no pairSecret: from before encryption, when the token travelled unprotected, so it is replaced too
      ...(isSecret(pairSecret) ? { pairSecret } : { pairSecret: newSecret(), token: randomBytes(16).toString('hex'), fresh: true }), phones: readPhones(phones), port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 8787, // a bad port is not worth the pairing
      ...(isBrowserId(browser) ? { browser } : {}), ...(alerts === undefined ? {} : { alerts: readAlertSettings(alerts) }),
      ...(typeof receivedDir === 'string' && isAbsolute(receivedDir) ? { receivedDir } : {}),
      ...(look === undefined ? {} : { look: readLook(look) }),
      ...(typeof widget?.on === 'boolean' ? { widget: { on: widget.on, ...(Number.isInteger(widget.x) && Number.isInteger(widget.y) ? { x: widget.x, y: widget.y } : {}) } } : {}),
      ...(typeof recentCopies === 'boolean' ? { recentCopies } : {}),
      ...(typeof away?.on === 'boolean' && isSecret(away.secret) ? { away: { on: away.on, ask: away.ask === true, secret: away.secret } } : {}),
      ...(typeof relay === 'string' && relay ? { relay } : {}),
    };
  } catch { return 'damaged'; }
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

// A pairing secret made while reading is saved at once, or the next start would show another code.
function settle(dir: string, { fresh, ...c }: Config & { fresh?: boolean }): Config {
  if (fresh) saveConfig(dir, c);
  return c;
}

export function loadOrCreateConfig(dir: string, deps: ConfigDeps = {}): Config {
  const file = join(dir, 'config.json');
  const found = readConfig(file, deps);
  if (found && found !== 'damaged') return settle(dir, found);
  const damaged = found === 'damaged' ? setAside(dir, file) : null;
  const spare = readConfig(`${file}.tmp`, deps); // a save that got as far as the temporary file
  if (spare && spare !== 'damaged') {
    renameSync(`${file}.tmp`, file);
    console.warn(damaged ? `config.json was damaged; it is kept as ${damaged}, and the last saved copy is used.` : 'config.json was missing; the last saved copy is used.');
    return settle(dir, spare);
  }
  if (damaged) console.warn(`config.json was damaged; it is kept as ${damaged}. Phones need pairing again.`);
  const c: Config = { token: randomBytes(16).toString('hex'), port: 8787, pairSecret: newSecret(), phones: [] };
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
