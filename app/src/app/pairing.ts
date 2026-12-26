import type { Pairing } from './protocol';

export const OLD_LAPTOP = 'Rabtix now encrypts the link. Update Rabtix on your laptop, then scan its QR code again.';

const KEY = /^[0-9a-f]{64}$/;
const read = (text: string) => { try { return JSON.parse(text); } catch { return null; } };
const laptop = (p: { url?: unknown }) => typeof p?.url === 'string' && p.url.startsWith('ws://');

/** The QR code ({v:2,url,secret}) or a saved pairing ({url,id,key}). */
export function parsePairing(text: string): Pairing | null {
  const p = read(text);
  if (!laptop(p)) return null;
  if (p.v === 2) return typeof p.secret === 'string' && KEY.test(p.secret) ? { url: p.url, id: 'pair', key: p.secret } : null;
  return typeof p.id === 'string' && /^(pair|[0-9a-f]{12})$/.test(p.id) && typeof p.key === 'string' && KEY.test(p.key) ? { url: p.url, id: p.id, key: p.key } : null;
}

/** A code or a saved pairing from before the link was encrypted. */
export function isOldCode(text: string): boolean {
  const p = read(text);
  return laptop(p) && typeof p.token === 'string' && !!p.token;
}
