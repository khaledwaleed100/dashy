import type { Away, Pairing } from './protocol';

export const OLD_LAPTOP = 'Rabtix now encrypts the link. Update Rabtix on your laptop, then scan its QR code again.';

const KEY = /^[0-9a-f]{64}$/;
const read = (text: string) => { try { return JSON.parse(text); } catch { return null; } };
const laptop = (p: { url?: unknown }) => typeof p?.url === 'string' && p.url.startsWith('ws://');

/** A relay address is only taken secure (plain ws is for one on this computer, in tests), and only as the laptop gives it. */
export function validAway(v: unknown): Away | null {
  const a = v as Partial<Away> | null | undefined;
  return typeof a?.url === 'string' && /^(wss:\/\/[a-z0-9.-]+(:\d+)?|ws:\/\/127\.0\.0\.1:\d+)$/i.test(a.url) && typeof a.room === 'string' && KEY.test(a.room) ? { url: a.url, room: a.room } : null;
}

/** The QR code ({v:2,url,secret}) or a saved pairing ({url,id,key}). */
export function parsePairing(text: string): Pairing | null {
  const p = read(text);
  if (!laptop(p)) return null;
  if (p.v === 2) return typeof p.secret === 'string' && KEY.test(p.secret) ? { url: p.url, id: 'pair', key: p.secret } : null;
  if (!(typeof p.id === 'string' && /^(pair|[0-9a-f]{12})$/.test(p.id) && typeof p.key === 'string' && KEY.test(p.key))) return null;
  const away = p.id === 'pair' ? null : validAway(p.away);
  return { url: p.url, id: p.id, key: p.key, ...(away ? { away } : {}) };
}

/** A code or a saved pairing from before the link was encrypted. */
export function isOldCode(text: string): boolean {
  const p = read(text);
  return laptop(p) && typeof p.token === 'string' && !!p.token;
}
