import type { Pairing } from './protocol';

export function parsePairing(text: string): Pairing | null {
  try {
    const p = JSON.parse(text);
    if (typeof p?.url === 'string' && p.url.startsWith('ws://') && typeof p.token === 'string' && p.token) {
      return { url: p.url, token: p.token };
    }
  } catch {}
  return null;
}
