import type { Session } from './session';

/** A link Dashy will open, or null: http or https with a host, no user name or password (the same rules as the laptop). */
export function webLink(s: unknown): string | null {
  if (typeof s !== 'string' || s.length > 2000 || !/^\s*https?:\/\/\S+\s*$/i.test(s)) return null;
  try {
    const u = new URL(s.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.host && !u.username && !u.password && u.href.length <= 2000 ? u.href : null;
  } catch { return null; }
}

/** "Open on laptop". True when the laptop took it. */
export async function openOnLaptop(session: Session, url: string): Promise<boolean> {
  const link = webLink(url);
  if (!link) { session.say("That isn't a web link.", true); return false; }
  const features = session.conn.features();
  if (features && !features.includes('link')) { session.say('Update Dashy on your laptop to open links there.', true); return false; }
  if (!(await session.run('link.open', { url: link }, 15_000)).ok) return false; // Windows may take 10 s to open it
  session.say(`Opened on ${session.laptopName()}.`);
  return true;
}
