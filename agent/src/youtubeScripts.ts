// Everything here runs inside the YouTube page (via Chrome's debugging protocol) or validates what goes into it.
// UNVERIFIED against live YouTube: it relies on the <video> element and the page's ytInitialData, which YouTube may change.

const HOSTS = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);

/** Returns a safe https YouTube URL, or null. The laptop never navigates anywhere else. */
export function parseYoutubeUrl(input: string): string | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) return null;
  if (u.pathname === '/playlist') { // a playlist page doesn't play by itself; this link starts it
    const list = u.searchParams.get('list') ?? '';
    return /^[\w-]{10,64}$/.test(list) ? `https://www.youtube.com/watch?list=${list}` : null;
  }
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
  let playlist = null;
  const panel = document.querySelector('ytd-playlist-panel-renderer');
  if (panel) {
    const all = [];
    for (const it of Array.from(panel.querySelectorAll('ytd-playlist-panel-video-renderer'))) {
      const a = it.querySelector('a[href*="/watch"]');
      const id = a && new URL(a.getAttribute('href'), location.href).searchParams.get('v');
      if (!id) continue;
      const t = it.querySelector('#video-title');
      const d = it.querySelector('ytd-thumbnail-overlay-time-status-renderer #text, .badge-shape-wiz__text');
      all.push({ id, title: ((t && (t.getAttribute('title') || t.textContent)) || '').trim(), duration: ((d && d.textContent) || '').trim(), current: it.hasAttribute('selected') });
    }
    // long playlists: send a window of 50 around the playing video
    const cur = Math.max(0, all.findIndex((x) => x.current));
    const start = Math.max(0, Math.min(cur - 5, all.length - 50));
    const h = panel.querySelector('.title');
    if (all.length) playlist = { title: ((h && h.textContent) || '').trim(), items: all.slice(start, start + 50) };
  }
  return { title: document.title.replace(/ - YouTube$/, ''), playing: !v.paused && !v.ended, ended: !!v.ended, position: v.currentTime || 0,
    duration: isFinite(v.duration) ? v.duration : 0, volume: Math.round(v.volume * 100), muted: v.muted,
    ad: !!document.querySelector('.ad-showing'), url: location.href, playlist };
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
    const p = it.playlistRenderer;
    if (p && p.playlistId) {
      const th = p.thumbnails && p.thumbnails[0] && p.thumbnails[0].thumbnails;
      out.push({ kind: 'playlist', id: p.playlistId,
        title: (p.title && (p.title.simpleText || (p.title.runs || []).map((r) => r.text).join(''))) || '',
        channel: (p.shortBylineText && p.shortBylineText.runs && p.shortBylineText.runs[0] && p.shortBylineText.runs[0].text) || '',
        duration: p.videoCount ? p.videoCount + ' videos' : '', thumb: (th && th.length && th[th.length - 1].url) || '' });
      if (out.length >= 10) return out;
      continue;
    }
    const v = it.videoRenderer;
    if (!v || !v.videoId) continue;
    out.push({ kind: 'video', id: v.videoId, title: ((v.title && v.title.runs) || []).map((r) => r.text).join(''),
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
export const ACCOUNT_JS = `(() => {
  const onYt = !!(window.yt && window.yt.config_);
  const signedIn = !!(onYt && window.yt.config_.LOGGED_IN);
  let avatar = null;
  const img = document.querySelector('#avatar-btn img, button#avatar-btn img, ytd-topbar-menu-button-renderer img');
  const src = img && img.src;
  if (signedIn && typeof src === 'string' && src.startsWith('https://')) avatar = src;
  return { signedIn, avatar, name: null, onYt }; // onYt is internal: false on Google's own pages / while YouTube loads
})()`;

/** Play a video from the current playlist: click its entry, or reload that video inside the same playlist. */
export const jumpJs = (id: string) => `(() => {
  const id = ${JSON.stringify(id)};
  const a = Array.from(document.querySelectorAll('ytd-playlist-panel-video-renderer a[href*="/watch"]'))
    .find((x) => new URL(x.getAttribute('href'), location.href).searchParams.get('v') === id);
  if (a) { a.click(); return true; }
  const list = new URL(location.href).searchParams.get('list');
  if (!list) return false;
  location.href = '/watch?v=' + id + '&list=' + encodeURIComponent(list);
  return true;
})()`;
