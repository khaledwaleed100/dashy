// "Start with Windows": a shortcut, Rabtix.lnk, in the user's own Startup folder. No administrator rights; it can be
// seen and switched off in Task Manager. One short-lived PowerShell per call, the request on stdin as base64 JSON.
// The shortcut is made through IShellLinkW, not the usual script object, which cannot save a path with letters
// outside the system's code page (Arabic on an English Windows).
// UNVERIFIED on real hardware: written from the documented shell link interfaces, not run here.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { RunPs } from './windowsApps.ts';

// on: the shortcut starts Rabtix from this folder. other: there is a Rabtix.lnk, and it starts another one.
export type StartupState = { on: boolean; other: boolean };
export type Startup = { get(): Promise<StartupState>; set(on: boolean): Promise<StartupState> };

const TIMEOUT = 10_000; // from the request, waiting included: under the 12 s the server allows
const TOO_LITTLE = 1_000; // PowerShell can't be done in less
const FAILED = "Couldn't change the Windows start-up setting.";

// The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it, and the closing quote-at sits at column 0.
export const STARTUP_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

[ComImport, Guid("00021401-0000-0000-C000-000000000046")]
class ShellLinkObject { }

// Every method up to SetPath, in the interface's own order.
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
interface IShellLinkW {
  void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, IntPtr findData, uint flags);
  void GetIDList(out IntPtr list);
  void SetIDList(IntPtr list);
  void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int max);
  void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
  void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder folder, int max);
  void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string folder);
  void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder arguments, int max);
  void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
  void GetHotkey(out short key);
  void SetHotkey(short key);
  void GetShowCmd(out int show);
  void SetShowCmd(int show);
  void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, out int index);
  void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string file, int index);
  void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string file, uint reserved);
  void Resolve(IntPtr window, uint flags);
  void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
}

public static class RabtixShortcut {
  // The launcher itself, except for a .bat where the folder's name has & or ^: Windows cannot start it there without help.
  static void Command(string launcher, out string target, out string arguments) {
    if (!launcher.EndsWith(".bat", StringComparison.OrdinalIgnoreCase) || launcher.IndexOfAny(new char[] { '&', '^' }) < 0) {
      target = launcher;
      arguments = "--startup";
      return;
    }
    target = Path.Combine(Environment.SystemDirectory, "cmd.exe");
    arguments = "/d /s /c \"\"" + launcher + "\" --startup\"";
  }

  public static void Create(string file, string launcher, string folder) {
    string target, arguments;
    Command(launcher, out target, out arguments);
    IShellLinkW link = (IShellLinkW)new ShellLinkObject();
    link.SetPath(target);
    link.SetArguments(arguments);
    link.SetWorkingDirectory(folder);
    link.SetDescription("Rabtix");
    link.SetShowCmd(7); // minimised, without taking the focus
    ((IPersistFile)link).Save(file, true);
  }

  // Does it start the launcher in THIS folder?
  public static bool IsOurs(string file, string launcher) {
    string target, arguments;
    Command(launcher, out target, out arguments);
    try {
      IShellLinkW link = (IShellLinkW)new ShellLinkObject();
      ((IPersistFile)link).Load(file, 0);
      StringBuilder path = new StringBuilder(1024);
      link.GetPath(path, path.Capacity, IntPtr.Zero, 4); // as stored
      StringBuilder given = new StringBuilder(2048);
      link.GetArguments(given, given.Capacity);
      return string.Equals(path.ToString(), target, StringComparison.OrdinalIgnoreCase)
        && string.Equals(given.ToString(), arguments, StringComparison.OrdinalIgnoreCase);
    } catch (Exception) { return false; }
  }
}
"@
  Add-Type -TypeDefinition $source
  $req = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())) | ConvertFrom-Json
  $dir = [Environment]::GetFolderPath('Startup')
  if (-not $dir) { throw 'no startup folder' }
  $lnk = [System.IO.Path]::Combine($dir, 'Rabtix.lnk')
  # the shortcut from before the app was renamed
  $old = [System.IO.Path]::Combine($dir, 'Dashy.lnk')
  $folder = [string]$req.folder
  $bat = [System.IO.Path]::Combine($folder, 'Start Rabtix.bat')
  $exe = [System.IO.Path]::Combine($folder, 'Rabtix.exe')
  # Rabtix.exe, or the .bat where antivirus removed it
  $want = if ([System.IO.File]::Exists($exe)) { $exe } else { $bat }
  function Test-Ours { return [System.IO.File]::Exists($lnk) -and ([RabtixShortcut]::IsOurs($lnk, $exe) -or [RabtixShortcut]::IsOurs($lnk, $bat)) }
  if ($req.op -eq 'refresh' -and [System.IO.File]::Exists($old)) {
    if ([System.IO.File]::Exists($want)) { [RabtixShortcut]::Create($lnk, $want, $folder); Remove-Item -LiteralPath $old -Force }
  }
  if (($req.op -eq 'on' -or $req.op -eq 'off') -and [System.IO.File]::Exists($old)) { Remove-Item -LiteralPath $old -Force }
  if ($req.op -eq 'on') {
    if (-not [System.IO.File]::Exists($want)) { throw 'no launcher' }
    [RabtixShortcut]::Create($lnk, $want, $folder)
  }
  elseif ($req.op -eq 'refresh') {
    if ((Test-Ours) -and -not [RabtixShortcut]::IsOurs($lnk, $want)) { [RabtixShortcut]::Create($lnk, $want, $folder) }
  }
  elseif ($req.op -eq 'off') {
    if ([System.IO.File]::Exists($lnk)) { Remove-Item -LiteralPath $lnk -Force }
  }
  elseif ($req.op -ne 'get') { throw 'bad op' }
  $on = 'false'
  $other = 'false'
  if (Test-Ours) { $on = 'true' }
  elseif ([System.IO.File]::Exists($lnk)) { $other = 'true' }
  [Console]::Out.WriteLine('{"ok":true,"on":' + $on + ',"other":' + $other + '}')
}
catch {
  [Console]::Out.WriteLine('{"ok":false}')
  exit 1
}
`;

// The long name of a folder: %TEMP% is often written short (ABCDEF~1) where the program's own path is not, or the reverse.
const full = (p: string) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const isInside = (folder: string, parent: string) => {
  const rel = relative(full(parent), full(folder)); // on Windows, regardless of case
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export function createStartup(o: { run: RunPs; folder: string; temp?: string; now?: () => number }): Startup & { refresh(): Promise<StartupState> } {
  const now = o.now ?? (() => performance.now());
  let chain: Promise<unknown> = Promise.resolve();
  let reading: Promise<StartupState> | null = null; // shared by every get() until a change is asked for
  // One call at a time; a failed one must not block the next. Returns the setting as read back.
  const call = (op: 'get' | 'on' | 'off' | 'refresh'): Promise<StartupState> => {
    const due = now() + TIMEOUT;
    const next = chain.then(async () => {
      try {
        const left = Math.floor(due - now()); // execFile refuses a fraction
        if (left < TOO_LITTLE) throw new Error('no time left');
        const out = await o.run(STARTUP_PS1, left, Buffer.from(JSON.stringify({ op, folder: o.folder }), 'utf8').toString('base64') + '\n');
        const r = JSON.parse(out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '') as { ok?: unknown; on?: unknown; other?: unknown };
        if (r.ok === true && typeof r.on === 'boolean' && typeof r.other === 'boolean') return { on: r.on, other: r.other };
      } catch { /* one message for every failure: the details can hold paths */ }
      throw new Error(FAILED);
    });
    chain = next.catch(() => {});
    return next;
  };
  return {
    // At each start: a shortcut of ours that starts the wrong launcher (a .bat from v0.11) is rewritten.
    refresh: () => call('refresh'),
    get() {
      if (reading) return reading;
      const mine = (reading = call('get'));
      const done = () => { if (reading === mine) reading = null; };
      mine.then(done, done);
      return mine;
    },
    async set(on: boolean) {
      // A zip opened by double-click runs from the temporary folder, which Windows empties.
      if (on && isInside(o.folder, o.temp ?? tmpdir())) throw new Error('Move the Rabtix folder out of the temporary folder first.');
      reading = null; // a read asked for from now on must come after this change
      const state = await call(on ? 'on' : 'off');
      if (state.on !== on || (!on && state.other)) throw new Error(FAILED);
      return state;
    },
  };
}

// Stands in with FAKE=1.
export function fakeStartup(): Startup {
  let now = false;
  const state = () => ({ on: now, other: false });
  return { get: async () => state(), set: async (on) => { now = on; return state(); } };
}
