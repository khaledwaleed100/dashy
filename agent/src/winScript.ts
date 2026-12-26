// PowerShell worker for Windows. Reads one JSON command per line, writes one JSON reply per line.
// UNVERIFIED on real hardware: written from the Core Audio / WMI / keybd_event APIs, not run here.
export const WORKER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
# Without these, Windows PowerShell uses the OEM code page and Arabic (or any non-ASCII text) is garbled both ways.
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int _0(); int _1(); int _2();
  int SetMasterVolumeLevel(float db, Guid ctx);
  int SetMasterVolumeLevelScalar(float level, Guid ctx);
  int _3();
  int GetMasterVolumeLevelScalar(out float level);
  int _4(); int _5(); int _6(); int _7();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int clsCtx, IntPtr p, out IAudioEndpointVolume ep); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int _0(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

public static class Vol {
  static IAudioEndpointVolume Ep() {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    Guid iid = typeof(IAudioEndpointVolume).GUID; IAudioEndpointVolume ep;
    dev.Activate(ref iid, 23, IntPtr.Zero, out ep);
    return ep;
  }
  public static float Get() { float l; Ep().GetMasterVolumeLevelScalar(out l); return l; }
  public static void Set(float l) { Ep().SetMasterVolumeLevelScalar(l, Guid.Empty); }
  public static bool GetMute() { bool m; Ep().GetMute(out m); return m; }
  public static void SetMute(bool m) { Ep().SetMute(m, Guid.Empty); }
}
// Sound by app (per-program volume). Vtable order follows audioclient / audiopolicy.h; every slot before the methods we call is a placeholder.
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceAS { [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
// IAudioSessionManager2 : IAudioSessionManager { GetAudioSessionControl, GetSimpleAudioVolume } then GetSessionEnumerator.
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
  [PreserveSig] int _0(); [PreserveSig] int _1();
  [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
}
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
  [PreserveSig] int GetCount(out int n);
  [PreserveSig] int GetSession(int i, out IAudioSessionControl c);
}
// IAudioSessionControl: GetState, GetDisplayName, SetDisplayName, GetIconPath, SetIconPath, GetGroupingParam, SetGroupingParam, Register/UnregisterAudioSessionNotification.
[Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl {
  [PreserveSig] int GetState(out int state);
  [PreserveSig] int _1(); [PreserveSig] int _2(); [PreserveSig] int _3(); [PreserveSig] int _4(); [PreserveSig] int _5(); [PreserveSig] int _6(); [PreserveSig] int _7(); [PreserveSig] int _8();
}
// IAudioSessionControl2 : IAudioSessionControl (9 methods), then GetSessionIdentifier, GetSessionInstanceIdentifier, GetProcessId, IsSystemSoundsSession, SetDuckingPreference.
[Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  [PreserveSig] int _0(); [PreserveSig] int _1(); [PreserveSig] int _2(); [PreserveSig] int _3(); [PreserveSig] int _4(); [PreserveSig] int _5(); [PreserveSig] int _6(); [PreserveSig] int _7(); [PreserveSig] int _8();
  [PreserveSig] int _9(); [PreserveSig] int _10();
  [PreserveSig] int GetProcessId(out uint pid);
  [PreserveSig] int IsSystemSoundsSession(); // S_OK (0) = this is the system-sounds session
}
[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
  [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
  [PreserveSig] int GetMasterVolume(out float level);
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
public class MixApp { public string Key; public string Name; public float Volume; public bool Muted; public bool Active; }
public static class Mix {
  class Sess { public string Key; public string Name; public int State; public ISimpleAudioVolume Svc; }
  static IAudioSessionManager2 Mgr() {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var d2 = (IMMDeviceAS)(object)dev;
    Guid iid = typeof(IAudioSessionManager2).GUID; object o;
    Marshal.ThrowExceptionForHR(d2.Activate(ref iid, 23, IntPtr.Zero, out o));
    return (IAudioSessionManager2)o;
  }
  // Program key = lowercase process name of the session's pid; the system-sounds session, expired sessions and sessions of finished processes are left out.
  // Display names (FileDescription, slow) are only read when the caller needs them (List); Set and Mute only need the key.
  // When there were sessions and every one of them failed, that is an API problem, not "no sound": it throws so the phone hides the card.
  static System.Collections.Generic.List<Sess> All(bool display) {
    IAudioSessionEnumerator e; Marshal.ThrowExceptionForHR(Mgr().GetSessionEnumerator(out e));
    int n; Marshal.ThrowExceptionForHR(e.GetCount(out n));
    var names = new System.Collections.Generic.Dictionary<int, string[]>();
    var list = new System.Collections.Generic.List<Sess>();
    int threw = 0;
    for (int i = 0; i < n; i++) {
      try {
        IAudioSessionControl c;
        if (e.GetSession(i, out c) < 0 || c == null) throw new InvalidOperationException("session unavailable");
        var c2 = (IAudioSessionControl2)c;
        if (c2.IsSystemSoundsSession() == 0) continue;
        uint pid; if (c2.GetProcessId(out pid) < 0 || pid == 0) continue; // success codes such as AUDCLNT_S_NO_SINGLE_PROCESS are not failures
        int st; if (c.GetState(out st) < 0 || st == 2) continue; // 2 = expired
        if (!names.ContainsKey((int)pid)) {
          string[] nm = null;
          System.Diagnostics.Process p = null;
          try {
            p = System.Diagnostics.Process.GetProcessById((int)pid);
            string disp = p.ProcessName;
            if (display) {
              try { string d = p.MainModule.FileVersionInfo.FileDescription; if (!string.IsNullOrWhiteSpace(d)) disp = d.Trim(); } catch { }
            }
            nm = new string[] { p.ProcessName.ToLowerInvariant(), disp };
          } catch { } finally { if (p != null) p.Dispose(); }
          names[(int)pid] = nm;
        }
        var info = names[(int)pid]; if (info == null) continue;
        list.Add(new Sess { Key = info[0], Name = info[1], State = st, Svc = (ISimpleAudioVolume)c });
      } catch { threw++; }
    }
    if (n > 0 && threw == n) throw new InvalidOperationException("audio sessions unavailable");
    return list;
  }
  // One row per program: highest session volume, muted only when every session is muted, active when any session is playing (state 1).
  public static MixApp[] List() {
    var rows = new System.Collections.Generic.Dictionary<string, MixApp>(); var allMuted = new System.Collections.Generic.Dictionary<string, bool>();
    foreach (var s in All(true)) {
      float v = 0; bool m = false;
      if (s.Svc.GetMasterVolume(out v) < 0 || s.Svc.GetMute(out m) < 0) continue; // unreadable session: leave it out
      MixApp a;
      if (!rows.TryGetValue(s.Key, out a)) { a = new MixApp { Key = s.Key, Name = s.Name, Volume = v, Active = s.State == 1 }; rows[s.Key] = a; allMuted[s.Key] = m; }
      else { a.Volume = Math.Max(a.Volume, v); a.Active = a.Active || s.State == 1; allMuted[s.Key] = allMuted[s.Key] && m; }
    }
    var res = new System.Collections.Generic.List<MixApp>();
    foreach (var kv in rows) { kv.Value.Muted = allMuted[kv.Key]; res.Add(kv.Value); }
    return res.ToArray();
  }
  // True only when at least one session of that program really took the new level.
  public static bool Set(string key, float level) {
    bool found = false; Guid g = Guid.Empty;
    foreach (var s in All(false)) { if (s.Key == key && s.Svc.SetMasterVolume(level, ref g) >= 0) found = true; }
    return found;
  }
  // Unmute every session when all are muted, otherwise mute every session. Returns the new state, null when no session of that program could be read or changed.
  public static bool? Mute(string key) {
    var mine = new System.Collections.Generic.List<Sess>();
    bool allMuted = true;
    foreach (var s in All(false)) {
      if (s.Key != key) continue;
      bool m; if (s.Svc.GetMute(out m) < 0) continue;
      mine.Add(s); if (!m) allMuted = false;
    }
    if (mine.Count == 0) return null;
    bool now = !allMuted, changed = false; Guid g = Guid.Empty;
    foreach (var s in mine) { if (s.Svc.SetMute(now, ref g) >= 0) changed = true; }
    if (!changed) return null;
    return now;
  }
}
public static class Keys {
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  static uint Ext(byte k) { return (k == 0x5B || k == 0x5C) ? 1u : 0u; } // the Windows keys are "extended" keys
  // Small pauses and real scan codes: Windows shell shortcuts such as Win+Ctrl+Shift+B ignore a burst of bare events.
  public static void Tap(params byte[] k) {
    foreach (var x in k) { keybd_event(x, (byte)MapVirtualKey(x, 0), Ext(x), UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
    for (int i = k.Length - 1; i >= 0; i--) { keybd_event(k[i], (byte)MapVirtualKey(k[i], 0), Ext(k[i]) | 2u, UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
  }
}
// Bringing a program to the front (the Tasks screen). Only ever given pids the agent itself listed.
public static class Win {
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
// Keep awake (SetThreadExecutionState lasts while the calling thread lives, so it is only ever called from the helper's main loop)
// and the Windows power mode (overlay scheme, Windows 10 1709+; missing API = unsupported).
public static class Pwr {
  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
  [DllImport("powrprof.dll")] static extern uint PowerGetEffectiveOverlayScheme(out Guid scheme);
  [DllImport("powrprof.dll")] static extern uint PowerSetActiveOverlayScheme(Guid scheme);
  const uint ES_CONTINUOUS = 0x80000000, ES_SYSTEM_REQUIRED = 0x1, ES_DISPLAY_REQUIRED = 0x2;
  public static void Hold(bool on, bool screen) {
    uint f = ES_CONTINUOUS;
    if (on) { f |= ES_SYSTEM_REQUIRED; if (screen) f |= ES_DISPLAY_REQUIRED; }
    SetThreadExecutionState(f); // returns the previous state (0 is legitimate); the helper records what it asked for
  }
  public static Guid GetOverlay() { Guid g; if (PowerGetEffectiveOverlayScheme(out g) != 0) throw new Exception("overlay unavailable"); return g; }
  public static void SetOverlay(Guid g) { if (PowerSetActiveOverlayScheme(g) != 0) throw new Exception("overlay refused"); }
}
// Running programs for the no-window check: pid, parent, name, processor time, memory and file, and which of them own a
// window. Reads only; a process Windows won't open keeps nulls.
public static class Procs {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int priority; public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Mem { public uint cb, faults; public UIntPtr peakWs, ws, a, b, c, d, pagefile, peakPagefile; }
  [StructLayout(LayoutKind.Sequential)]
  struct Rect { public int left, top, right, bottom; }
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool First(IntPtr snap, ref Entry e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Next(IntPtr snap, ref Entry e);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll", EntryPoint = "K32GetProcessMemoryInfo")] static extern bool MemoryInfo(IntPtr h, out Mem m, uint cb);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "QueryFullProcessImageNameW")] static extern bool ImageName(IntPtr h, uint flags, System.Text.StringBuilder name, ref uint size);
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder name, int max);

  public static object[] List() {
    var rows = new System.Collections.Generic.List<object>();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    if (snap == new IntPtr(-1)) return rows.ToArray();
    try {
      var e = new Entry(); e.size = (uint)Marshal.SizeOf(typeof(Entry));
      for (bool ok = First(snap, ref e); ok; ok = Next(snap, ref e)) {
        if (e.pid == 0) continue;
        object cpu = null, mem = null, path = null;
        IntPtr h = OpenProcess(0x1000, false, e.pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (h != IntPtr.Zero) {
          try {
            long created, exited, kernel, user;
            if (GetProcessTimes(h, out created, out exited, out kernel, out user)) cpu = (kernel + user) / 10000;
            Mem m; if (MemoryInfo(h, out m, (uint)Marshal.SizeOf(typeof(Mem)))) mem = (long)m.ws.ToUInt64();
            var s = new System.Text.StringBuilder(1024); uint n = 1024;
            if (ImageName(h, 0, s, ref n)) path = s.ToString();
          } finally { CloseHandle(h); }
        }
        rows.Add(new object[] { (long)e.pid, (long)e.parent, e.exe, cpu, mem, path });
      }
    } finally { CloseHandle(snap); }
    return rows.ToArray();
  }
  // Pids that own a window on screen or minimised. A Store app's window belongs to ApplicationFrameHost, with the app's own inside it.
  public static long[] Windows() {
    var pids = new System.Collections.Generic.Dictionary<long, bool>();
    EnumProc child = delegate(IntPtr h, IntPtr p) { uint id; GetWindowThreadProcessId(h, out id); pids[id] = true; return true; };
    EnumWindows(delegate(IntPtr h, IntPtr p) {
      if (!IsWindowVisible(h)) return true;
      Rect r;
      if (!IsIconic(h) && (!GetWindowRect(h, out r) || r.right <= r.left || r.bottom <= r.top)) return true;
      uint id; GetWindowThreadProcessId(h, out id); pids[id] = true;
      var c = new System.Text.StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() == "ApplicationFrameWindow") EnumChildWindows(h, child, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    var res = new long[pids.Count]; pids.Keys.CopyTo(res, 0);
    return res;
  }
}
"@

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
$script:awakeOn = $false; $script:awakeScreen = $false
$PowerGuids = @{ efficiency = '961cc777-2547-4f9d-8174-7d86181b8a7a'; balanced = '00000000-0000-0000-0000-000000000000'; performance = 'ded574b5-45a0-4f42-8737-46345c09c238' }
function Get-PowerMode {
  try { $g = [Pwr]::GetOverlay().ToString(); foreach ($k in $PowerGuids.Keys) { if ($PowerGuids[$k] -eq $g) { return $k } }; return $null } catch { return $null }
}
# One answer carries everything the laptop's power state needs, so the agent makes a single helper call (mode is $null when it cannot be read).
function Get-PowerInfo { return @{ holding = $script:awakeOn; screen = $script:awakeScreen; mode = (Get-PowerMode) } }
# Graphics engine time per process, counted up since it started; $null where Windows doesn't count it.
$script:gpuCat = $null
function Get-GpuTime {
  try {
    if (-not $script:gpuCat) { $script:gpuCat = New-Object System.Diagnostics.PerformanceCounterCategory('GPU Engine') }
    $col = $script:gpuCat.ReadCategory()['Utilization Percentage']
    $rows = New-Object System.Collections.ArrayList
    foreach ($k in $col.Keys) { $v = $col[$k].RawValue; if ($v -gt 0) { [void]$rows.Add(@([string]$k, $v)) } }
    return ,$rows.ToArray()
  } catch { return $null }
}
function Await($op, $type, $ms = -1) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait($ms)) { throw 'Windows did not answer.' }; $t.Result }
$mgr = $null
try {
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType = WindowsRuntime] | Out-Null
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch { $mgr = $null }
$pickApp = ''
# The video Rabtix's own YouTube plays belongs to the YouTube panel: a browser session with that title is left out of Media.
$hideTitles = @()
function Get-PlainTitle($t) { return (([string]$t) -replace '^\(\d+\+?\)\s*', '' -replace '\s+-\s+YouTube$', '').Trim() }
function Test-Own($s) {
  if (-not $script:hideTitles.Count -or $s.SourceAppUserModelId -notmatch 'chrome|edge|brave|opera|vivaldi') { return $false }
  try { $t = Get-PlainTitle (Get-Props $s).Title } catch { return $false }
  return [bool]($t -and ($script:hideTitles -contains $t))
}
function Get-Sessions { @($mgr.GetSessions() | Where-Object { -not (Test-Own $_) }) }
# Which player to show: the one the person picked, else whichever is actually playing, else Windows' current one.
function Get-Sess {
  if (-not $mgr) { return $null }
  $all = @(Get-Sessions)
  if ($script:pickApp) { $m = $all | Where-Object { $_.SourceAppUserModelId -eq $script:pickApp } | Select-Object -First 1; if ($m) { return $m } }
  $playing = $all | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } | Select-Object -First 1
  if ($playing) { return $playing }
  $cur = $mgr.GetCurrentSession()
  if ($cur -and -not (Test-Own $cur)) { return $cur }
  return ($all | Select-Object -First 1)
}
function Get-Props($s) { Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 2000 }

# Media keys go to whatever Windows likes, which may be Rabtix's video: while that has a session, tell the shown player directly.
function Send-Media($method, $vk) {
  if ($mgr -and @($mgr.GetSessions() | Where-Object { Test-Own $_ }).Count) {
    $s = Get-Sess
    if (-not $s) { throw 'Nothing is playing on the laptop.' }
    [void](Await ($s.$method()) ([bool]))
  } else { [Keys]::Tap($vk) }
}

function Get-Bright {
  try { (Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness } catch { $null }
}
function Set-Bright($level) {
  try {
    Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods |
      Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = [byte]$level } | Out-Null
  } catch { throw "This screen does not support brightness changes." }
}

# Clipboard pictures live as files in %TEMP%\dashy-clips; only their paths cross the JSON pipe.
function Get-ClipDir {
  $d = Join-Path $env:TEMP 'dashy-clips'
  if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d | Out-Null }
  return $d
}
# Only files inside the clipboard folder may be read or put on the clipboard.
function Assert-InClipDir($path) {
  $root = [System.IO.Path]::GetFullPath((Get-ClipDir)).TrimEnd('\') + '\'
  $full = [System.IO.Path]::GetFullPath([string]$path)
  if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'That picture is not available.' }
}
# Read a picture file without keeping it locked.
function Open-Img($path) {
  $bytes = [System.IO.File]::ReadAllBytes($path)
  return (New-Object System.Drawing.Bitmap((New-Object System.IO.MemoryStream(,$bytes))))
}
# JPEG file of a picture, long side at most $max (0 = full size), at the given quality. Transparent areas turn white.
function Save-Scaled($img, $path, $max, $quality) {
  $long = [math]::Max($img.Width, $img.Height)
  $scale = 1.0
  if ($max -gt 0 -and $long -gt $max) { $scale = $max / $long }
  $w = [math]::Max(1, [int][math]::Round($img.Width * $scale)); $h = [math]::Max(1, [int][math]::Round($img.Height * $scale))
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  try {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.Clear([System.Drawing.Color]::White)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.DrawImage($img, 0, 0, $w, $h)
    } finally { $g.Dispose() }
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
    $bmp.Save($path, $codec, $ep)
  } finally { $bmp.Dispose() }
}

# True for what an app marked as not to be kept (password managers do). A mark that can't be read counts as private.
function Test-ClipPrivate {
  $o = [Windows.Forms.Clipboard]::GetDataObject()
  if (-not $o) { return $false }
  if ($o.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing')) { return $true }
  if (-not $o.GetDataPresent('CanIncludeInClipboardHistory')) { return $false }
  $m = $o.GetData('CanIncludeInClipboardHistory')
  if (-not ($m -is [System.IO.MemoryStream])) { return $true }
  $b = $m.ToArray()
  return ($b.Length -lt 4 -or [BitConverter]::ToInt32($b, 0) -eq 0)
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $id = 0
  try {
    $r = $line | ConvertFrom-Json
    $id = $r.id
    $data = $null
    switch ($r.op) {
      'get'        { $data = @{ volume = [int][math]::Round([Vol]::Get() * 100); muted = [Vol]::GetMute(); brightness = (Get-Bright) } }
      'volume'     { [Vol]::Set([float]($r.level / 100.0)) }
      'mute'       { $m = -not [Vol]::GetMute(); [Vol]::SetMute($m); $data = $m }
      'mixerList'  {
        # $null (not an empty list) when the audio API could not start, so the phone can hide the card
        try {
          $rows = @()
          foreach ($a in [Mix]::List()) { $rows += @{ app = [string]$a.Key; name = [string]$a.Name; volume = [int][math]::Round($a.Volume * 100); muted = [bool]$a.Muted; active = [bool]$a.Active } }
          $data = $rows
        } catch { $data = $null }
      }
      'mixerSet'   { try { $data = [bool][Mix]::Set([string]$r.app, [float]($r.level / 100.0)) } catch { $data = $false } }
      'mixerMute'  { try { $data = [Mix]::Mute([string]$r.app) } catch { $data = $null } }
      'awake'      { [Pwr]::Hold([bool]$r.on, [bool]$r.screen); $script:awakeOn = [bool]$r.on; $script:awakeScreen = ([bool]$r.on -and [bool]$r.screen); $data = Get-PowerInfo }
      'awakeGet'   { $data = Get-PowerInfo }
      'powerModeSet' {
        # same shape as awakeGet; mode is the value read back, $null when Windows refused
        try { [Pwr]::SetOverlay([Guid]$PowerGuids[[string]$r.mode]); $data = Get-PowerInfo } catch { $data = Get-PowerInfo; $data.mode = $null }
      }
      'brightness' { Set-Bright $r.level }
      'playPause'  { Send-Media 'TryTogglePlayPauseAsync' 0xB3 }
      'next'       { Send-Media 'TrySkipNextAsync' 0xB0 }
      'prev'       { Send-Media 'TrySkipPreviousAsync' 0xB1 }
      # F13 and F14 are on no keyboard, so they clash with nothing; Discord is told to listen for them.
      'discord'    {
        $vk = switch ([string]$r.kind) { 'mute' { 0x7C } 'deafen' { 0x7D } default { throw "Unknown operation." } }
        $data = [bool](Get-Process -Name Discord, DiscordPTB, DiscordCanary -ErrorAction SilentlyContinue)
        if ($data) { [Keys]::Tap([byte]$vk) }
      }
      'gpuReset'   { [Keys]::Tap(0x5B, 0x11, 0x10, 0x42) }
      'lock'       { Start-Process rundll32.exe -ArgumentList 'user32.dll,LockWorkStation' }
      'sleep'      { Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-Command',"Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend',` + "`" + String.raw`$false,` + "`" + String.raw`$false)" }
      'shutdown'   { Start-Process shutdown.exe -ArgumentList '/s','/t','10' -WindowStyle Hidden }
      'cancelShutdown' { Start-Process shutdown.exe -ArgumentList '/a' -WindowStyle Hidden }
      'shuffle'    {
        $s = Get-Sess
        if (-not $s) { throw 'Nothing is playing on the laptop.' }
        $on = -not [bool]$s.GetPlaybackInfo().IsShuffleActive
        if (-not (Await ($s.TryChangeShuffleActiveAsync($on)) ([bool]))) { throw "This player doesn't support shuffle." }
      }
      'repeat'     {
        $s = Get-Sess
        if (-not $s) { throw 'Nothing is playing on the laptop.' }
        $next = switch ([int]$s.GetPlaybackInfo().AutoRepeatMode) { 0 { 2 } 2 { 1 } default { 0 } }  # off -> all -> one -> off
        if (-not (Await ($s.TryChangeAutoRepeatModeAsync([Windows.Media.MediaPlaybackAutoRepeatMode]$next)) ([bool]))) { throw "This player doesn't support repeat." }
      }
      'pick'       { $script:pickApp = [string]$r.app }
      'procs'      { $data = @{ procs = [Procs]::List(); windows = [Procs]::Windows(); gpu = (Get-GpuTime) } }
      'net'        {
        # bytes so far of every connection that leads somewhere (net.ts makes a speed of it)
        $data = @(foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
          if ([string]$n.OperationalStatus -eq 'Up' -and $n.GetIPProperties().GatewayAddresses.Count -gt 0) {
            $s = $n.GetIPStatistics()
            @{ id = [string]$n.Id; rx = $s.BytesReceived; tx = $s.BytesSent }
          }
        })
      }
      'focus'      {
        # first of the given pids that owns a window: restore if minimised, tap Alt (gets past Windows' foreground rule), raise.
        # Never throws: no window, a closed process or Windows saying no all end as $false.
        $data = $false
        try {
          foreach ($p in @($r.pids)) {
            $proc = Get-Process -Id ([int]$p) -ErrorAction SilentlyContinue
            if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
              $h = $proc.MainWindowHandle
              if ([Win]::IsIconic($h)) { [void][Win]::ShowWindowAsync($h, 9) }
              [Keys]::Tap(0x12)
              $data = [bool][Win]::SetForegroundWindow($h)
              break
            }
          }
        } catch { $data = $false }
      }
      'diag'       {
        $list = @()
        if ($mgr) { foreach ($x in @($mgr.GetSessions())) { $pp = Get-Props $x; $list += @{ app = [string]$x.SourceAppUserModelId; status = [string]$x.GetPlaybackInfo().PlaybackStatus; title = [string]$pp.Title; artist = [string]$pp.Artist; album = [string]$pp.AlbumTitle } } }
        $data = @{ powershell = $PSVersionTable.PSVersion.ToString(); os = [Environment]::OSVersion.VersionString; outEnc = [Console]::OutputEncoding.WebName; inEnc = [Console]::InputEncoding.WebName; mediaApi = [bool]$mgr; sessions = $list; echo = [string]$r.text }
      }
      'clipSeq'    { $data = [int64][Keys]::GetClipboardSequenceNumber() }
      'clipGet'    {
        # items a password manager marks as sensitive are never read
        if (-not (Test-ClipPrivate)) {
          if ([Windows.Forms.Clipboard]::ContainsImage()) {
            $img = [Windows.Forms.Clipboard]::GetImage()
            try {
              $dir = Get-ClipDir; $g = [guid]::NewGuid().ToString('N')
              $png = Join-Path $dir ($g + '.png'); $prev = Join-Path $dir ($g + '-p.jpg')
              $img.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
              try { Save-Scaled $img $prev 1024 85 } catch { Remove-Item -LiteralPath $png -Force -ErrorAction SilentlyContinue; throw }
              $data = @{ kind = 'image'; file = $png; preview = $prev }
            } finally { $img.Dispose() }
          } elseif ([Windows.Forms.Clipboard]::ContainsText()) {
            $data = @{ kind = 'text'; text = [Windows.Forms.Clipboard]::GetText() }
          }
        }
      }
      'clipPeek'   {
        # Recent copies: all in memory, nothing written. Copied files, huge text and huge pictures give nothing.
        $data = @{ kind = 'none' }
        if (-not (Test-ClipPrivate)) {
          if ([Windows.Forms.Clipboard]::ContainsFileDropList()) {
          } elseif ([Windows.Forms.Clipboard]::ContainsImage()) {
            $img = [Windows.Forms.Clipboard]::GetImage()
            try {
              $png = New-Object System.IO.MemoryStream
              # plain colours and one resolution: the same picture copied again gives the same bytes
              $flat = $img.Clone((New-Object System.Drawing.Rectangle(0, 0, $img.Width, $img.Height)), [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
              try { $flat.SetResolution(96, 96); $flat.Save($png, [System.Drawing.Imaging.ImageFormat]::Png) } finally { $flat.Dispose() }
              if ($png.Length -le 6291456) {
                $small = New-Object System.IO.MemoryStream
                Save-Scaled $img $small 200 75
                $data = @{ kind = 'image'; png = [Convert]::ToBase64String($png.ToArray()); preview = 'data:image/jpeg;base64,' + [Convert]::ToBase64String($small.ToArray()) }
              }
            } finally { $img.Dispose() }
          } elseif ([Windows.Forms.Clipboard]::ContainsText()) {
            $text = [Windows.Forms.Clipboard]::GetText()
            if ($text.Length -le 100000) { $data = @{ kind = 'text'; text = $text } }
          }
        }
      }
      'clipSetText'  { [Windows.Forms.Clipboard]::SetText([string]$r.text) }
      'clipSetImageFile' {
        Assert-InClipDir $r.file
        $img = Open-Img ([string]$r.file)
        try { [Windows.Forms.Clipboard]::SetImage($img) } finally { $img.Dispose() }
      }
      'clipPreview' {
        Assert-InClipDir $r.file
        $src = [string]$r.file; $out = Join-Path (Get-ClipDir) ([System.IO.Path]::GetFileNameWithoutExtension($src) + '-p.jpg')
        $img = Open-Img $src
        try { Save-Scaled $img $out 1024 85 } finally { $img.Dispose() }
        $data = $out
      }
      'clipJpeg' {
        Assert-InClipDir $r.file
        $src = [string]$r.file; $out = Join-Path (Get-ClipDir) ([System.IO.Path]::GetFileNameWithoutExtension($src) + '-full.jpg')
        $img = Open-Img $src
        try { Save-Scaled $img $out 0 92 } finally { $img.Dispose() }
        $data = $out
      }
      'now'        {
        $script:hideTitles = @($r.hide | ForEach-Object { Get-PlainTitle $_ } | Where-Object { $_ })
        $s = Get-Sess
        if ($s) {
          $p = Get-Props $s; $tl = $s.GetTimelineProperties(); $playing = ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
          # null when the player can't do it, so the app hides the button
          $ctl = $s.GetPlaybackInfo().Controls
          $shuf = if ($ctl.IsShuffleEnabled) { [bool]$s.GetPlaybackInfo().IsShuffleActive } else { $null }
          $rep = if ($ctl.IsRepeatEnabled) { switch ([int]$s.GetPlaybackInfo().AutoRepeatMode) { 1 { 'track' } 2 { 'list' } default { 'off' } } } else { $null }
          $pos = $tl.Position.TotalSeconds - $tl.StartTime.TotalSeconds
          if ($playing) { $pos += ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds }
          $dur = $tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds
          $all = @(Get-Sessions | ForEach-Object { @{ app = [string]$_.SourceAppUserModelId; playing = ($_.GetPlaybackInfo().PlaybackStatus -eq 'Playing') } })
          # shown even without a title: some players send no metadata, and "nothing is playing" would be wrong
          $data = @{ title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle; app = [string]$s.SourceAppUserModelId; sessions = $all; playing = $playing; shuffle = $shuf; repeat = $rep; position = [math]::Round([math]::Min($pos, $dur), 1); duration = [math]::Round($dur, 1) }
        }
      }
      'art'        {
        $s = Get-Sess
        if ($s) {
          $p = Get-Props $s
          if ($p.Thumbnail) {
            $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
            $ms = New-Object System.IO.MemoryStream
            [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st).CopyTo($ms)
            $data = 'data:' + $st.ContentType + ';base64,' + [Convert]::ToBase64String($ms.ToArray())
          }
        }
      }
      default      { throw "Unknown operation." }
    }
    [Console]::Out.WriteLine((@{ id = $id; ok = $true; data = $data } | ConvertTo-Json -Compress -Depth 4))
  } catch {
    [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
`;
