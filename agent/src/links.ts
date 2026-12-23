// A web link, checked the same way whichever side sent it. What is used is always the normalised URL.href.
const MAX_LINK = 2000;

export function parseWebLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > MAX_LINK) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) return null;
  return u.href.length > MAX_LINK ? null : u.href;
}
