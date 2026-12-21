// Windows side of the Apps screen. The list and the icons each run in their OWN short-lived PowerShell, never the
// shared helper, so a slow first Get-StartApps can't stall volume, music or the clipboard.
// UNVERIFIED on real hardware: written from the Get-StartApps / System.Drawing docs, not run here.
import { execFile, spawn } from 'node:child_process';
import type { AppEntry, AppSource } from './apps.ts';

export type RunPs = (script: string, timeoutMs: number, input?: string) => Promise<string>;

const SCAN_MS = 12_000;
const ICONS_MS = 12_000;
const UTF8_OUT = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false';

export const scanScript = `
$ErrorActionPreference = 'Stop'
${UTF8_OUT}
Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress
`;

// Ids arrive on stdin, one base64 (UTF-8) id per line, so no id is ever part of the script text.
// Only rooted paths to existing files get an icon; anything that fails for an id leaves it null (a letter tile).
export const iconsScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Drawing
$out = @{}
foreach ($line in ([Console]::In.ReadToEnd() -split '\r?\n')) {
  $t = $line.Trim()
  if (-not $t) { continue }
  $id = $null; $icon = $null; $src = $null; $bmp = $null; $g = $null; $ms = $null
  try {
    $id = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($t))
    $out[$id] = $null
    if ([System.IO.Path]::IsPathRooted($id) -and (Test-Path -LiteralPath $id -PathType Leaf)) {
      $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($id)
      if ($icon) {
        $src = $icon.ToBitmap()
        $bmp = New-Object System.Drawing.Bitmap(64, 64, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.DrawImage($src, 0, 0, 64, 64)
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $out[$id] = 'data:image/png;base64,' + [Convert]::ToBase64String($ms.ToArray())
      }
    }
  } catch {
    if ($null -ne $id) { $out[$id] = $null }
  } finally {
    if ($g) { $g.Dispose() }; if ($bmp) { $bmp.Dispose() }; if ($src) { $src.Dispose() }; if ($icon) { $icon.Dispose() }; if ($ms) { $ms.Dispose() }
  }
}
[Console]::Out.Write(($out | ConvertTo-Json -Compress))
`;

// JSON is the last non-empty line; anything before it (warnings) is ignored.
const lastJson = (stdout: string): unknown => {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return undefined;
  return JSON.parse(lines[lines.length - 1]);
};

// PowerShell sends one app as a bare object and many as an array.
export function parseStartApps(stdout: string): AppEntry[] {
  let j: unknown;
  try { j = lastJson(stdout); } catch { throw new Error("Couldn't read the list of programs on the laptop."); }
  if (j === undefined || j === null) return [];
  const items = Array.isArray(j) ? j : [j];
  const out: AppEntry[] = [];
  for (const x of items) {
    if (!x || typeof x !== 'object') continue;
    const { Name, AppID } = x as { Name?: unknown; AppID?: unknown };
    if (typeof Name !== 'string' || typeof AppID !== 'string') continue;
    const name = Name.trim(), id = AppID.trim();
    if (name && id) out.push({ id, name });
  }
  return out;
}

const PNG = 'data:image/png;base64,';
export function parseIcons(stdout: string, ids: string[]): Record<string, string | null> {
  let j: unknown;
  try { j = lastJson(stdout); } catch { j = undefined; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error("Couldn't read the program icons.");
  const got = j as Record<string, unknown>;
  return Object.fromEntries(ids.map((id) => { const v = got[id]; return [id, typeof v === 'string' && v.startsWith(PNG) ? v : null]; }));
}

// Drive-letter paths only: Store app ids and known-folder ids stay letter tiles this round, and network paths are never touched.
const isFilePath = (id: string) => /^[A-Za-z]:\\/.test(id);

// powershell.exe in its own process; `input` goes to stdin, which is then closed.
export const runPowerShell = (script: string, timeoutMs: number, input?: string, exec: typeof execFile = execFile): Promise<string> =>
  new Promise((resolve, reject) => {
    const c = exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, out) => (err ? reject(err) : resolve(String(out))));
    c.stdin?.on('error', () => {});
    c.stdin?.end(input ?? '');
  });

// Explorer opens the app by its Start-menu id: ONE argument, no shell, detached, and we don't wait for it.
// spawn, not execFile: execFile quietly drops `detached` (it forwards only a few options), and nothing is read back anyway.
export function launchApp(id: string, run: typeof spawn = spawn): void {
  const c = run('explorer.exe', ['shell:AppsFolder\\' + id], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
  c.on('error', () => {}); // a failed start must never become an uncaught error
  c.unref();
}

export function windowsAppSource(o: { run?: RunPs; launch?: (id: string) => void } = {}): AppSource {
  const run: RunPs = o.run ?? ((script, ms, input) => runPowerShell(script, ms, input));
  const launch = o.launch ?? ((id: string) => launchApp(id));
  return {
    async scan() {
      let out: string;
      try { out = await run(scanScript, SCAN_MS); } catch { throw new Error("Couldn't read the list of programs on the laptop."); }
      return parseStartApps(out);
    },
    async icons(ids) {
      const files = ids.filter(isFilePath);
      const res: Record<string, string | null> = Object.fromEntries(ids.map((id) => [id, null]));
      if (!files.length) return res;
      let out: string;
      try { out = await run(iconsScript, ICONS_MS, files.map((id) => Buffer.from(id, 'utf8').toString('base64')).join('\n') + '\n'); }
      catch { throw new Error("Couldn't read the program icons."); }
      return { ...res, ...parseIcons(out, files) };
    },
    async open(id) {
      try { launch(id); } catch { throw new Error("Couldn't open that program."); }
    },
  };
}
