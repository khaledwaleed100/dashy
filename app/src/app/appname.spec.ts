import { describe, it, expect } from 'vitest';
import { appName } from './appname';

describe('appName', () => {
  it('turns Windows app ids into readable names', () => {
    expect(appName('AnghamiLtd.Anghami_8wekyb3d8bbwe!App')).toBe('Anghami');
    expect(appName('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify')).toBe('Spotify');
    expect(appName('chrome.exe')).toBe('Chrome');
    expect(appName('Spotify.exe')).toBe('Spotify');
    expect(appName('Firefox-308046B0AF4A39CB')).toBe('Firefox');
    expect(appName('MSEdge')).toBe('MSEdge');
  });
  it('empty or missing is an empty string', () => { expect(appName('')).toBe(''); expect(appName(undefined)).toBe(''); });
});
