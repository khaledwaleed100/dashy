/** "AnghamiLtd.Anghami_8wekyb3d8bbwe!App" -> "Anghami", "SpotifyAB.SpotifyMusic_x!Spotify" -> "Spotify", "chrome.exe" -> "Chrome". */
export function appName(id?: string): string {
  if (!id) return '';
  const [pkg, app] = id.split('!');
  let n = app && app.toLowerCase() !== 'app' ? app : pkg;
  n = n.replace(/\.exe$/i, '').split('_')[0].replace(/-[0-9A-F]{8,}$/i, '');
  n = n.split('.').pop() || n;
  return n.charAt(0).toUpperCase() + n.slice(1);
}
