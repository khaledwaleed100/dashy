// PowerShell worker for Windows. Reads one JSON command per line, writes one JSON reply per line.
// UNVERIFIED on real hardware: written from the Core Audio / WMI / keybd_event APIs, not run here.
export const WORKER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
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
  public static void Tap(params byte[] k) {
    foreach (var x in k) keybd_event(x, 0, 0, UIntPtr.Zero);
    for (int i = k.Length - 1; i >= 0; i--) keybd_event(k[i], 0, 2, UIntPtr.Zero);
  }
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
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch { $mgr = $null }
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
      'clipSeq'    { $data = [int64][Keys]::GetClipboardSequenceNumber() }
      'clipGet'    {
        # items a password manager marks as sensitive are never read
        if (-not [Windows.Forms.Clipboard]::ContainsData('ExcludeClipboardContentFromMonitorProcessing')) {
          if ([Windows.Forms.Clipboard]::ContainsImage()) {
            $img = [Windows.Forms.Clipboard]::GetImage(); $ms = New-Object System.IO.MemoryStream
            $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $data = @{ kind = 'image'; image = 'data:image/png;base64,' + [Convert]::ToBase64String($ms.ToArray()) }
          } elseif ([Windows.Forms.Clipboard]::ContainsText()) {
            $data = @{ kind = 'text'; text = [Windows.Forms.Clipboard]::GetText() }
          }
        }
      }
      'clipSetText'  { [Windows.Forms.Clipboard]::SetText([string]$r.text) }
      'clipSetImage' {
        $bytes = [Convert]::FromBase64String(($r.image -replace '^data:image/[a-z]+;base64,', ''))
        [Windows.Forms.Clipboard]::SetImage([System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(,$bytes))))
      }
      'now'        {
        $s = if ($mgr) { $mgr.GetCurrentSession() } else { $null }
        if ($s) {
          $p = Get-Props $s; $tl = $s.GetTimelineProperties(); $playing = ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
          $pos = $tl.Position.TotalSeconds - $tl.StartTime.TotalSeconds
          if ($playing) { $pos += ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds }
          $dur = $tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds
          if ($p.Title) { $data = @{ title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle; playing = $playing; position = [math]::Round([math]::Min($pos, $dur), 1); duration = [math]::Round($dur, 1) } }
        }
      }
      'art'        {
        $s = if ($mgr) { $mgr.GetCurrentSession() } else { $null }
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
