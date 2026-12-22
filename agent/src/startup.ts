// "Start with Windows": a shortcut, Dashy.lnk, in the user's own Startup folder. No administrator rights; it can be
// seen and switched off in Task Manager. One short-lived PowerShell per call, the request on stdin as base64 JSON.
// The shortcut is made through IShellLinkW, not the usual script object, which cannot save a path with letters
// outside the system's code page (Arabic on an English Windows).
// UNVERIFIED on real hardware: written from the documented shell link interfaces, not run here.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { RunPs } from './windowsApps.ts';

export type Startup = { get(): Promise<boolean>; set(on: boolean): Promise<boolean> };

const TIMEOUT = 10_000; // under the 12 s the server allows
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

public static class DashyShortcut {
  // The launcher itself, except where the folder's name has & or ^: Windows cannot start a .bat there without help.
  static void Command(string bat, out string target, out string arguments) {
    if (bat.IndexOfAny(new char[] { '&', '^' }) < 0) {
      target = bat;
      arguments = "--startup";
      return;
    }
    target = Path.Combine(Environment.SystemDirectory, "cmd.exe");
    arguments = "/d /s /c \"\"" + bat + "\" --startup\"";
  }

  public static void Create(string file, string bat, string folder) {
    string target, arguments;
    Command(bat, out target, out arguments);
    IShellLinkW link = (IShellLinkW)new ShellLinkObject();
    link.SetPath(target);
    link.SetArguments(arguments);
    link.SetWorkingDirectory(folder);
    link.SetDescription("Dashy");
    link.SetShowCmd(7); // minimised, without taking the focus
    ((IPersistFile)link).Save(file, true);
  }

  // Does it start the launcher in THIS folder?
  public static bool IsOurs(string file, string bat) {
    string target, arguments;
    Command(bat, out target, out arguments);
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
  $lnk = [System.IO.Path]::Combine([Environment]::GetFolderPath('Startup'), 'Dashy.lnk')
  $folder = [string]$req.folder
  $bat = [System.IO.Path]::Combine($folder, 'Start Dashy.bat')
  function Test-Ours { return [System.IO.File]::Exists($lnk) -and [DashyShortcut]::IsOurs($lnk, $bat) }
  if ($req.op -eq 'on') {
    if (-not [System.IO.File]::Exists($bat)) { throw 'no launcher' }
    [DashyShortcut]::Create($lnk, $bat, $folder)
  }
  elseif ($req.op -eq 'off') {
    if (Test-Ours) { Remove-Item -LiteralPath $lnk -Force }
  }
  elseif ($req.op -ne 'get') { throw 'bad op' }
  $on = 'false'
  if (Test-Ours) { $on = 'true' }
  [Console]::Out.WriteLine('{"ok":true,"on":' + $on + '}')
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

export function createStartup(o: { run: RunPs; folder: string; temp?: string }): Startup {
  let chain: Promise<unknown> = Promise.resolve();
  // One call at a time; a failed one must not block the next. Returns the setting as read back.
  const call = (op: 'get' | 'on' | 'off'): Promise<boolean> => {
    const next = chain.then(async () => {
      try {
        const out = await o.run(STARTUP_PS1, TIMEOUT, Buffer.from(JSON.stringify({ op, folder: o.folder }), 'utf8').toString('base64') + '\n');
        const reply = JSON.parse(out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '') as { ok?: unknown; on?: unknown };
        if (reply.ok === true && typeof reply.on === 'boolean') return reply.on;
      } catch { /* one message for every failure: the details can hold paths */ }
      throw new Error(FAILED);
    });
    chain = next.catch(() => {});
    return next;
  };
  return {
    get: () => call('get'),
    async set(on: boolean) {
      // A zip opened by double-click runs from the temporary folder, which Windows empties.
      if (on && isInside(o.folder, o.temp ?? tmpdir())) throw new Error('Move the Dashy folder out of the temporary folder first.');
      return call(on ? 'on' : 'off');
    },
  };
}

// Stands in with FAKE=1.
export function fakeStartup(): Startup {
  let now = false;
  return { get: async () => now, set: async (on) => (now = on) };
}
