// Windows' own file and folder windows, in a short-lived -STA PowerShell of their own, so an open window never
// holds up the shared helper. The request travels as base64 JSON on stdin; one JSON line comes back.
// UNVERIFIED on real hardware.
import { execFile } from 'node:child_process';
import { runPowerShell, type RunPs } from './windowsApps.ts';

const TEN_MINUTES = 600_000;
const FAILED = "Windows couldn't open the file window.";
const DRIVE = "Pick a folder on one of this laptop's drives.";

// What main.ts passes to createPicker: the file windows need a single-threaded apartment.
export const runSta: RunPs = (script, ms, input) =>
  runPowerShell(script, ms, input, ((file: string, args: string[], options: object, done: () => void) => execFile(file, ['-STA', ...args], options, done)) as unknown as typeof execFile);

export const PICK_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $req = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())) | ConvertFrom-Json
  # never seen itself: it only makes the dialog open in front of everything
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $owner.Opacity = 0
  $owner.StartPosition = 'CenterScreen'
  $owner.Show()
  $owner.Activate()
  $paths = @()
  if ($req.op -eq 'folder') {
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'Pick the folder for files from your phone'
    $d.ShowNewFolderButton = $true
    if ($req.start) { $d.SelectedPath = [string]$req.start }
    if ($d.ShowDialog($owner) -eq 'OK') { $paths = @([string]$d.SelectedPath) }
  } else {
    $d = New-Object System.Windows.Forms.OpenFileDialog
    $d.Title = 'Choose files to send'
    $d.Multiselect = $true
    $d.DereferenceLinks = $true
    if ($d.ShowDialog($owner) -eq 'OK') { $paths = @($d.FileNames) }
  }
  $owner.Dispose()
  [Console]::Out.WriteLine((@{ ok = $true; paths = @($paths) } | ConvertTo-Json -Compress))
}
catch {
  [Console]::Out.WriteLine('{"ok":false}')
  exit 1
}
`;

export function createPicker(o: { run: RunPs }): { files(): Promise<string[]>; folder(start: string): Promise<string | null> } {
  let open = false;
  const ask = async (op: 'files' | 'folder', start: string): Promise<string[]> => {
    if (open) throw new Error('A file window is already open.');
    open = true;
    try {
      const out = await o.run(PICK_PS1, TEN_MINUTES, Buffer.from(JSON.stringify({ op, start }), 'utf8').toString('base64') + '\n');
      const r = JSON.parse(out.trim().split(/\r?\n/).pop()!) as { ok?: unknown; paths?: unknown };
      if (r.ok !== true) throw new Error(FAILED);
      return (Array.isArray(r.paths) ? r.paths : [r.paths]).filter((p): p is string => typeof p === 'string');
    } catch {
      throw new Error(FAILED); // the details can hold paths
    } finally { open = false; }
  };
  return {
    files: async () => (await ask('files', '')).filter((p) => p !== ''),
    async folder(start) {
      const [path] = await ask('folder', start);
      if (path === undefined) return null;
      if (!/^[A-Za-z]:\\/.test(path)) throw new Error(DRIVE);
      return path;
    },
  };
}
