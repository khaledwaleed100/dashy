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
"@

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$mgr = $null
try {
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType = WindowsRuntime] | Out-Null
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch { $mgr = $null }
$pickApp = ''
# Which player to show: the one the person picked, else whichever is actually playing, else Windows' current one.
function Get-Sess {
  if (-not $mgr) { return $null }
  $all = @($mgr.GetSessions())
  if ($script:pickApp) { $m = $all | Where-Object { $_.SourceAppUserModelId -eq $script:pickApp } | Select-Object -First 1; if ($m) { return $m } }
  $playing = $all | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } | Select-Object -First 1
  if ($playing) { return $playing }
  $cur = $mgr.GetCurrentSession()
  if ($cur) { return $cur }
  return ($all | Select-Object -First 1)
}
function Get-Props($s) { Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) }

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
      'brightness' { Set-Bright $r.level }
      'playPause'  { [Keys]::Tap(0xB3) }
      'next'       { [Keys]::Tap(0xB0) }
      'prev'       { [Keys]::Tap(0xB1) }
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
        if (-not [Windows.Forms.Clipboard]::ContainsData('ExcludeClipboardContentFromMonitorProcessing')) {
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
          $all = @($mgr.GetSessions() | ForEach-Object { @{ app = [string]$_.SourceAppUserModelId; playing = ($_.GetPlaybackInfo().PlaybackStatus -eq 'Playing') } })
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
