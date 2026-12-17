export type YtInput = { kind: 'url'; url: string } | { kind: 'search'; query: string };

const LINK = /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be)\/\S+$/i;

/** One box does both jobs: a YouTube link opens, anything else is searched. */
export function ytInput(text: string): YtInput | null {
  const t = text.trim();
  if (!t) return null;
  if (LINK.test(t)) return { kind: 'url', url: /^https?:\/\//i.test(t) ? t : `https://${t}` };
  return { kind: 'search', query: t };
}
