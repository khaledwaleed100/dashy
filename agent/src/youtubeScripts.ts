// Everything here runs inside the YouTube page (via Chrome's debugging protocol) or validates what goes into it.
// UNVERIFIED against live YouTube: it relies on the <video> element and the page's ytInitialData, which YouTube may change.

const HOSTS = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);

/** Returns a safe https YouTube URL, or null. The laptop never navigates anywhere else. */
export function parseYoutubeUrl(input: string): string | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) return null;
  if (u.hostname === 'youtu.be') {
    const id = u.pathname.slice(1);
    return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
  }
  return u.href;
}

export const searchUrl = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
export const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export const STATE_JS = `(() => {
  // the home page and search results play muted previews: only a watch page or a short counts
  const path = new URL(location.href).pathname;
  if (path !== '/watch' && !path.startsWith('/shorts/')) return null;
  const v = document.querySelector('video');
  if (!v) return null;
  return { title: document.title.replace(/ - YouTube$/, ''), playing: !v.paused && !v.ended, position: v.currentTime || 0,
    duration: isFinite(v.duration) ? v.duration : 0, volume: Math.round(v.volume * 100), muted: v.muted,
    ad: !!document.querySelector('.ad-showing'), url: location.href };
})()`;

// null = this query's results page isn't ready yet (caller keeps waiting)
export const searchJs = (q: string) => `(() => {
  if (new URL(location.href).searchParams.get('search_query') !== ${JSON.stringify(q)}) return null;
  const d = window.ytInitialData;
  const sections = d && d.contents && d.contents.twoColumnSearchResultsRenderer && d.contents.twoColumnSearchResultsRenderer.primaryContents
    && d.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer && d.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents;
  if (!sections) return null;
  const out = [];
  for (const s of sections) for (const it of ((s.itemSectionRenderer && s.itemSectionRenderer.contents) || [])) {
    const v = it.videoRenderer;
    if (!v || !v.videoId) continue;
    out.push({ id: v.videoId, title: ((v.title && v.title.runs) || []).map((r) => r.text).join(''),
      channel: (v.ownerText && v.ownerText.runs && v.ownerText.runs[0] && v.ownerText.runs[0].text) || '',
      duration: (v.lengthText && v.lengthText.simpleText) || '' });
    if (out.length >= 10) return out;
  }
  return out;
})()`;

const withVideo = (body: string) => `(() => { const v = document.querySelector('video'); if (!v) return false; ${body}; return true; })()`;
export const PLAY_PAUSE_JS = withVideo('v.paused ? v.play() : v.pause()');
export const seekJs = (a: { delta?: number; to?: number }) =>
  withVideo(a.to !== undefined
    ? `v.currentTime = Math.max(0, Math.min(v.duration || 1e9, ${a.to}))`
    : `v.currentTime = Math.max(0, Math.min(v.duration || 1e9, v.currentTime + ${a.delta}))`);
export const volumeJs = (level: number) => withVideo(`v.muted = false; v.volume = ${level / 100}`);
export const FULLSCREEN_JS = `(() => { if (document.fullscreenElement) { document.exitFullscreen(); return true; }
  const p = document.querySelector('.html5-video-player') || document.querySelector('video'); if (!p) return false; p.requestFullscreen(); return true; })()`;
export const clickJs = (selector: string) => `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b || b.offsetParent === null) return false; b.click(); return true; })()`;

// Opened in the laptop's Chrome so the person types their Google password there; the app never sees it.
export const SIGNIN_URL = `https://accounts.google.com/ServiceLogin?service=youtube&continue=${encodeURIComponent('https://www.youtube.com/')}`;
export const ACCOUNT_JS = `(() => !!(window.yt && window.yt.config_ && window.yt.config_.LOGGED_IN))()`;
