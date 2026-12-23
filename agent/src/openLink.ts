// Opens a web link in the laptop's own browser. The address is checked here again and travels on stdin,
// never on a command line. UNVERIFIED on real hardware.
import type { RunPs } from './windowsApps.ts';

export const OPEN_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $url = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
  $scheme = ([Uri]$url).Scheme
  if ($scheme -ne 'http' -and $scheme -ne 'https') { throw 'not a web link' }
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $url
  $start.UseShellExecute = $true
  [System.Diagnostics.Process]::Start($start) | Out-Null
  [Console]::Out.WriteLine('{"ok":true}')
}
catch {
  [Console]::Out.WriteLine('{"ok":false}')
  exit 1
}
`;

// The address to use, or a throw: http or https, a host, no user name or password.
function webLink(url: unknown): string {
  if (typeof url === 'string' && url.length <= 2000) {
    try {
      const u = new URL(url);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && !u.username && !u.password) return u.href;
    } catch { /* not an address at all */ }
  }
  throw new Error("That isn't a web link.");
}

export function createLinkOpener(o: { run: RunPs }): (url: string) => Promise<void> {
  return async (url) => {
    const href = webLink(url);
    try {
      const out = await o.run(OPEN_PS1, 10_000, Buffer.from(href, 'utf8').toString('base64') + '\n');
      if ((JSON.parse(out.trim().split(/\r?\n/).pop()!) as { ok?: unknown }).ok === true) return;
    } catch { /* the details hold the address */ }
    throw new Error("Windows couldn't open that link.");
  };
}
