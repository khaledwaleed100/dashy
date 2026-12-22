// Screen capture for Windows: one short-lived PowerShell per call (see windowsScreen.ts), never the shared helper, so a compile error
// or a hang here can only disable Screen peek. It reads ONE base64 line of JSON { op, screenId, maxSide, quality } from stdin and writes
// exactly one UTF-8 JSON line (no BOM) to stdout: { ok, screens } for list, { ok, jpeg, w, h } for peek, or { ok:false, error }.
// A failure is { ok:false, error:'capture failed', stage, type }: stage is compile/request/list/noscreen/capture/encode and type the exception
// type name, never message text (which can hold paths). The agent logs them in its own window; nothing from here reaches the phone.
// An omitted screenId means the primary screen; one that does not exist is stage noscreen.
// UNVERIFIED on real hardware: written from the documented System.Drawing / user32 APIs, not run here.
// The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it, and the closing quote-at sits at column 0.
// The process is made DPI-aware (per-monitor v2, else system) BEFORE any screen API is touched, so sizes are real pixels.
export const SCREEN_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdout = [Console]::OpenStandardOutput()
function Write-Line([string]$text) {
  $bytes = $utf8.GetBytes($text + [string][char]10)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}
$stage = 'compile'
try {
$source = @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class DpiAware {
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 is the handle value -4 (Windows 10 1703 and newer); older Windows falls back to system awareness.
  public static void Enable() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; }
    catch (EntryPointNotFoundException) { }
    try { SetProcessDPIAware(); }
    catch (EntryPointNotFoundException) { }
  }
}

public sealed class Shot {
  public string Data;
  public int W;
  public int H;
}

public static class ScreenCap {
  // Where a failure happened, read by the PowerShell catch block: capture, then encode.
  public static string Stage = "capture";

  // The encoded picture never exceeds 6 000 000 bytes (8 000 000 as base64): quality drops until it fits.
  const int MaxBytes = 6000000;

  public static Shot Capture(int x, int y, int w, int h, int maxSide, int quality) {
    if (w < 1 || h < 1) throw new InvalidOperationException("empty screen");
    int tw = w, th = h;
    int longSide = Math.Max(w, h);
    if (longSide > maxSide) {
      double k = (double)maxSide / longSide;
      tw = Math.Max(1, (int)Math.Round(w * k));
      th = Math.Max(1, (int)Math.Round(h * k));
    }
    using (Bitmap full = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(full)) {
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
      }
      Stage = "encode";
      if (tw == w && th == h) return Encode(full, quality, tw, th);
      using (Bitmap small = new Bitmap(tw, th, PixelFormat.Format24bppRgb)) {
        using (Graphics g2 = Graphics.FromImage(small)) {
          g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g2.SmoothingMode = SmoothingMode.HighQuality;
          g2.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g2.CompositingQuality = CompositingQuality.HighQuality;
          // Edge pixels wrap back into the picture, so shrinking leaves no dark line along the borders.
          using (ImageAttributes ia = new ImageAttributes()) {
            ia.SetWrapMode(WrapMode.TileFlipXY);
            g2.DrawImage(full, new Rectangle(0, 0, tw, th), 0, 0, w, h, GraphicsUnit.Pixel, ia);
          }
        }
        return Encode(small, quality, tw, th);
      }
    }
  }

  static Shot Encode(Bitmap bmp, int quality, int w, int h) {
    ImageCodecInfo codec = null;
    foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) {
      if (c.MimeType == "image/jpeg") { codec = c; break; }
    }
    if (codec == null) throw new InvalidOperationException("no jpeg encoder");
    int q = quality;
    while (true) {
      byte[] bytes;
      using (MemoryStream ms = new MemoryStream()) {
        using (EncoderParameters ps = new EncoderParameters(1)) {
          ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)q);
          bmp.Save(ms, codec, ps);
        }
        bytes = ms.ToArray();
      }
      if (bytes.Length <= MaxBytes) {
        Shot s = new Shot();
        s.Data = Convert.ToBase64String(bytes);
        s.W = w;
        s.H = h;
        return s;
      }
      if (q <= 10) throw new InvalidOperationException("picture too large");
      q = Math.Max(10, q - 15);
    }
  }
}
"@
  Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing, System.Windows.Forms
  [DpiAware]::Enable()
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $stage = 'request'
  $raw = [Console]::In.ReadToEnd().Trim()
  $req = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($raw)) | ConvertFrom-Json
  $all = @([System.Windows.Forms.Screen]::AllScreens)

  if ($req.op -eq 'list') {
    $stage = 'list'
    $items = @()
    for ($i = 0; $i -lt $all.Length; $i++) {
      $b = $all[$i].Bounds
      $items += @{ id = $i; name = ('Screen ' + ($i + 1)); w = [int]$b.Width; h = [int]$b.Height; primary = [bool]$all[$i].Primary }
    }
    Write-Line (@{ ok = $true; screens = @($items) } | ConvertTo-Json -Compress -Depth 4)
  }
  elseif ($req.op -eq 'peek') {
    $stage = 'noscreen'
    if ($null -eq $req.screenId) {
      $id = 0
      for ($i = 0; $i -lt $all.Length; $i++) { if ($all[$i].Primary) { $id = $i; break } }
    } else { $id = [int]$req.screenId }
    if ($id -lt 0 -or $id -ge $all.Length) { throw 'no such screen' }
    $stage = 'capture'
    $maxSide = [Math]::Min(2000, [Math]::Max(400, [int]$req.maxSide))
    $quality = [Math]::Min(90, [Math]::Max(40, [int]$req.quality))
    $b = $all[$id].Bounds
    try { $shot = [ScreenCap]::Capture($b.X, $b.Y, $b.Width, $b.Height, $maxSide, $quality) }
    catch { $stage = [ScreenCap]::Stage; throw }
    Write-Line ('{"ok":true,"jpeg":"data:image/jpeg;base64,' + $shot.Data + '","w":' + $shot.W + ',"h":' + $shot.H + '}')
  }
  else { throw 'bad op' }
}
catch {
  # GetBaseException: PowerShell wraps .NET call failures in MethodInvocationException, which says nothing. Only a stage word and the type name leave this script: never message text, which can hold paths.
  $type = [string]$_.Exception.GetBaseException().GetType().Name -replace '[^A-Za-z0-9]', ''
  Write-Line ('{"ok":false,"error":"capture failed","stage":"' + $stage + '","type":"' + $type + '"}')
  exit 1
}
exit 0
`;
