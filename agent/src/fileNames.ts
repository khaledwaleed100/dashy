// Pure helpers for the Send files feature: the only thing standing between a
// phone-supplied string and the laptop's file system. No `fs`, no I/O.
import path from 'node:path';

const MAX_RAW = 2000;
const MAX_NAME = 150;
const MAX_EXT = 20; // characters after the dot
const MAX_UNIQUE_TRIES = 10_000;

// Windows device names; the superscript digits are reserved by Windows too.
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i;

// Characters that become '_': the Windows-forbidden set, C0/C1 controls, bidi
// controls, and lookalikes of separators/forbidden characters (fullwidth forms,
// division slash, fraction slash, reverse solidus operators).
const UNSAFE = new RegExp(
  '[<>:"|?*\\u0000-\\u001f\\u007f-\\u009f' +
    '\\u200e\\u200f\\u061c\\u202a-\\u202e\\u2066-\\u2069' +
    '\\u2044\\u2215\\u2216\\u29f5\\uff0f\\uff3c\\uff1a\\uff02\\uff1c\\uff1e\\uff5c\\uff1f\\uff0a]',
  'g',
);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const TRAILING = /[. ]+$/;

const isReserved = (s: string): boolean => RESERVED.test(s.split('.')[0].replace(/ +$/, ''));

// Cut to MAX_NAME UTF-16 units keeping a short extension, never splitting a
// surrogate pair, and never leaving trailing dots or spaces.
const fit = (s: string): string => {
  if (s.length > MAX_NAME) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot - 1 <= MAX_EXT ? s.slice(dot) : '';
    let base = ext ? s.slice(0, dot) : s;
    base = base.slice(0, MAX_NAME - ext.length);
    if (/[\uD800-\uDBFF]$/.test(base)) base = base.slice(0, -1);
    s = (base.replace(TRAILING, '') || 'file') + ext;
  }
  return s.replace(TRAILING, '') || 'file';
};

/** The safe file name for a phone-supplied string, or null when it cannot be made safe. */
export const sanitizeName = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || raw.length > MAX_RAW) return null;
  const parts = raw.replace(LONE_SURROGATE, '_').split(/[/\\]/);
  const last = parts[parts.length - 1];
  if (last === '.' || last === '..') return '_';
  let s = last.replace(UNSAFE, '_').replace(TRAILING, '');
  if (s === '') return 'file';
  s = fit(s);
  if (isReserved(s) || /^desktop\.ini$/i.test(s) || /^dashy-[0-9a-f]+\.part$/i.test(s)) s = fit(`_${s}`); // the agent's own part-file pattern: a saved file must never look like one (cleanStale)
  return s;
};

/** `a.txt` -> `a (2).txt` -> `a (3).txt` ... until `exists` says the candidate is free. */
export const uniqueName = (name: string, exists: (candidate: string) => boolean): string => {
  if (!exists(name)) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; n < 2 + MAX_UNIQUE_TRIES; n++) {
    const suffix = ` (${n})${ext}`;
    let b = base;
    if (b.length + suffix.length > MAX_NAME) {
      b = b.slice(0, Math.max(1, MAX_NAME - suffix.length));
      if (/[\uD800-\uDBFF]$/.test(b)) b = b.slice(0, -1);
    }
    const candidate = `${b}${suffix}`;
    if (!exists(candidate)) return candidate;
  }
  throw new Error('no free file name');
};

export interface InsideOptions {
  /** Which path rules to use; defaults to the running platform. */
  platform?: 'win32' | 'posix';
  /** Compare case-insensitively; defaults to true on win32, false on posix. */
  caseInsensitive?: boolean;
}

/** True when `candidate`, once resolved, is strictly below `base` (the base itself is not inside). */
export const isInside = (base: string, candidate: string, opts: InsideOptions = {}): boolean => {
  if (typeof base !== 'string' || typeof candidate !== 'string') return false;
  if (base === '' || candidate === '' || base.includes('\0') || candidate.includes('\0')) return false;
  const win = (opts.platform ?? (process.platform === 'win32' ? 'win32' : 'posix')) === 'win32';
  const p = win ? path.win32 : path.posix;
  // Only fully-qualified paths: resolving anything else would depend on the working directory.
  const qualified = (s: string): boolean =>
    win ? /^(?:[a-zA-Z]:[\\/]|[\\/]{2}[^\\/])/.test(s) : s.startsWith('/');
  if (!qualified(base) || !qualified(candidate)) return false;
  let b = p.resolve(base);
  let c = p.resolve(candidate);
  if (opts.caseInsensitive ?? win) { b = b.toLowerCase(); c = c.toLowerCase(); }
  const prefix = b.endsWith(p.sep) ? b : b + p.sep;
  if (!(c.length > prefix.length && c.startsWith(prefix))) return false;
  // Windows quietly drops trailing dots/spaces and treats ':' as an alternate data stream.
  return !c.slice(prefix.length).split(p.sep).some((part) => /[. ]$/.test(part) || part.includes(':'));
};
