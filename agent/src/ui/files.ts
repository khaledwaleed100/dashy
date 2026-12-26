// The files phones sent, for the laptop's window: list them, open one or show it in its folder. The window only
// ever names a file by an id issued here. UNVERIFIED on real hardware: the PowerShell has not run on Windows.
import { randomBytes } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { RunPs } from '../windowsApps.ts';

export type ReceivedFile = { id: string; name: string; size: number; at: number; open: boolean };
export type Received = { list(): Promise<ReceivedFile[]>; open(id: unknown): Promise<void>; show(id: unknown): Promise<void>; openPath(path: string, gone: string): Promise<void> };

// Only plain documents, pictures, audio and video are opened: nothing that can run code or hold a macro.
const OPENS = new Set(('pdf txt md csv docx xlsx pptx odt ods odp jpg jpeg png gif bmp webp heic heif tif tiff avif ' +
  'mp3 m4a aac wav flac ogg opus wma mp4 m4v mov mkv webm avi wmv 3gp').split(' '));
const canOpen = (name: string) => OPENS.has(extname(name).slice(1).toLowerCase());

const MAX = 100;
const GONE = "That file isn't there any more.";

// The request comes on stdin as base64 JSON. ShellExecute takes the path as it is; no wildcards, no command line.
export const FILES_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
  $req = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())) | ConvertFrom-Json
  $path = [string]$req.path
  if (-not [System.IO.File]::Exists($path)) { throw 'gone' }
  if ($req.op -eq 'open') {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $path
    $info.UseShellExecute = $true
    [void][System.Diagnostics.Process]::Start($info)
  }
  elseif ($req.op -eq 'show') {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class RabtixShow {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHParseDisplayName(string name, IntPtr context, out IntPtr pidl, uint asked, out uint got);
  [DllImport("shell32.dll")]
  static extern int SHOpenFolderAndSelectItems(IntPtr folder, uint count, IntPtr items, uint flags);
  [DllImport("shell32.dll")]
  static extern void ILFree(IntPtr pidl);

  public static void Show(string path) {
    IntPtr pidl;
    uint got;
    Marshal.ThrowExceptionForHR(SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out got));
    try { Marshal.ThrowExceptionForHR(SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0)); }
    finally { ILFree(pidl); }
  }
}
"@
    [RabtixShow]::Show($path)
  }
  else { throw 'bad op' }
  [Console]::Out.WriteLine('{"ok":true}')
}
catch {
  [Console]::Out.WriteLine('{"ok":false}')
  exit 1
}
`;

export function createReceived(o: { dir: () => string; run: RunPs }): Received {
  const dir = () => resolve(o.dir()); // it can be changed in Settings
  const ids = new Map<string, string>(), names = new Map<string, string>(); // name -> id, id -> name

  const act = async (op: 'open' | 'show', path: string, gone: string) => {
    if (!(await lstat(path).then((s) => s.isFile(), () => false))) throw new Error(gone);
    try {
      const out = await o.run(FILES_PS1, 10_000, Buffer.from(JSON.stringify({ op, path }), 'utf8').toString('base64') + '\n');
      if ((JSON.parse(out.trim().split(/\r?\n/).pop()!) as { ok?: unknown }).ok === true) return;
    } catch { /* one message for every failure: the details hold paths */ }
    throw new Error(op === 'open' ? "Windows couldn't open that file." : "Windows couldn't show that file.");
  };
  const named = (id: unknown): string => {
    const name = typeof id === 'string' ? names.get(id) : undefined;
    if (name === undefined) throw new Error(GONE);
    return name;
  };

  return {
    async list() {
      const entries = await readdir(dir(), { withFileTypes: true }).catch(() => []); // not there until a phone sends something
      const found: Omit<ReceivedFile, 'id' | 'open'>[] = [];
      await Promise.all(entries.map(async (e) => {
        const n = e.name.toLowerCase();
        if (!e.isFile() || n.startsWith('.') || n.endsWith('.part') || n === 'desktop.ini' || n === 'thumbs.db') return; // a link is not a file here
        const s = await lstat(join(dir(), e.name)).catch(() => null);
        if (s?.isFile()) found.push({ name: e.name, size: s.size, at: s.mtimeMs });
      }));
      return found.sort((a, b) => b.at - a.at).slice(0, MAX).map((f) => {
        let id = ids.get(f.name);
        if (!id) { id = randomBytes(9).toString('hex'); ids.set(f.name, id); names.set(id, f.name); }
        return { id, ...f, open: canOpen(f.name) };
      });
    },
    async open(id) {
      const name = named(id);
      if (!canOpen(name)) throw new Error('Rabtix only shows that kind of file in its folder.');
      await act('open', join(dir(), name), GONE);
    },
    async show(id) { await act('show', join(dir(), named(id)), GONE); },
    openPath: (path, gone) => act('open', path, gone),
  };
}

const amount = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);

// What the icon beside the clock says about files and links, and what a click on it does.
export function createNotices(o: { balloon(text: string, tag?: string): boolean; show(page?: string): void; watched(): boolean; received: Received }) {
  const asked = new Set<string>(); // offers already said
  const clicks = new Map<string, { name: string; open: boolean }>(); // balloon tag -> a saved file
  let n = 0;
  return {
    offer(t: { id: string; dir: string; state: string; phone: string; count: number; total: number }): void {
      if (t.dir !== 'in' || t.state !== 'asking' || asked.has(t.id)) return;
      asked.add(t.id);
      if (!o.watched()) o.show('files');
      o.balloon(`${t.phone || 'Your phone'} wants to send ${t.count === 1 ? '1 file' : `${t.count} files`} (${amount(t.total)}).`, 'offer');
    },
    saved(names: string[]): void {
      const name = names.at(-1)!, open = names.length === 1 && canOpen(name), tag = `saved${++n}`;
      clicks.set(tag, { name, open });
      clicks.delete(`saved${n - 20}`);
      o.balloon(names.length > 1 ? `Saved ${names.length} files. Click to see them.` : `Saved ${name}. Click to ${open ? 'open it' : 'see it in its folder'}.`, tag);
    },
    opened(url: string): void { o.balloon(`Opened ${new URL(url).hostname} from your phone.`); },
    // A click goes through the same open / show check as the window's buttons.
    async click(tag: string): Promise<void> {
      if (tag === 'offer') return o.show('files');
      const want = clicks.get(tag);
      if (!want) return;
      const file = (await o.received.list()).find((f) => f.name === want.name);
      if (file) await (want.open ? o.received.open(file.id) : o.received.show(file.id)).catch(() => {});
    },
  };
}
