// Input-only PowerShell helper (mouse, keys, typed text) for Windows. Reads one command per line: pointer movement as
// "m <dx> <dy>" and wheel notches as "s <dx> <dy>" (whole numbers, parsed in C# because ConvertFrom-Json is slow), the rest as JSON.
// movement and btn write NO reply; key / text / release reply { id, ok } or { id, ok:false, error }.
// UNVERIFIED on real hardware: written from the documented SendInput API, not run here. It is a separate
// process and script from WORKER_PS1 so a compile error here can never break the existing helper.
// The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it, and the closing quote-at sits at column 0.
export const INPUT_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class Inp {
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  // The union is as big as its largest member (MOUSEINPUT, 32 bytes on 64-bit), so INPUT is 40 bytes there: 4 + 4 padding + 32.
  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public InputUnion u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_EXTENDEDKEY = 0x1, KEYEVENTF_KEYUP = 0x2, KEYEVENTF_UNICODE = 0x4;
  const uint MOUSEEVENTF_MOVE = 0x1, MOUSEEVENTF_LEFTDOWN = 0x2, MOUSEEVENTF_LEFTUP = 0x4, MOUSEEVENTF_RIGHTDOWN = 0x8, MOUSEEVENTF_RIGHTUP = 0x10, MOUSEEVENTF_WHEEL = 0x800, MOUSEEVENTF_HWHEEL = 0x1000;

  static bool Send(INPUT[] items) { return SendInput((uint)items.Length, items, Marshal.SizeOf(typeof(INPUT))) == (uint)items.Length; }
  static INPUT Mouse(int dx, int dy, uint data, uint flags) {
    INPUT i = new INPUT();
    i.type = INPUT_MOUSE; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; i.u.mi.time = 0; i.u.mi.dwExtraInfo = UIntPtr.Zero;
    return i;
  }
  static INPUT Kbd(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT();
    i.type = INPUT_KEYBOARD; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; i.u.ki.time = 0; i.u.ki.dwExtraInfo = UIntPtr.Zero;
    return i;
  }
  // Arrows, Home/End, PageUp/PageDown, Insert, Delete and the Windows keys are "extended" keys.
  static bool Ext(ushort vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C; }
  static bool VkEvent(ushort vk, bool up) {
    uint flags = (Ext(vk) ? KEYEVENTF_EXTENDEDKEY : 0u) | (up ? KEYEVENTF_KEYUP : 0u);
    return Send(new INPUT[] { Kbd(vk, (ushort)MapVirtualKey(vk, 0), flags) });
  }
  static bool UnicodeUnit(char c) {
    return Send(new INPUT[] { Kbd(0, (ushort)c, KEYEVENTF_UNICODE), Kbd(0, (ushort)c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP) });
  }

  // SendInput reporting 0 events (for example input blocked) is an error, so typed text never claims success silently.
  // Being blocked by an elevated window is not reliably detectable: SendInput can still report success there.
  static void TypeUnit(char c) { if (!UnicodeUnit(c)) throw new InvalidOperationException("typing blocked"); }

  // Relative pointer move.
  public static void Move(int dx, int dy) { if (!Send(new INPUT[] { Mouse(dx, dy, 0, MOUSEEVENTF_MOVE) })) throw new InvalidOperationException("move blocked"); }
  // Whole wheel notches (120 units each). Positive dy scrolls the page down, positive dx scrolls right.
  public static void Scroll(int dx, int dy) {
    if (dy != 0) Send(new INPUT[] { Mouse(0, 0, unchecked((uint)(-dy * 120)), MOUSEEVENTF_WHEEL) });
    if (dx != 0) Send(new INPUT[] { Mouse(0, 0, unchecked((uint)(dx * 120)), MOUSEEVENTF_HWHEEL) });
  }
  // The two plain lines, "m <dx> <dy>" (move) and "s <dx> <dy>" (scroll). False: not one of them, so it is JSON.
  // A malformed or overflowing one is ignored, and so is a blocked move: this never throws.
  public static bool Line(string s) {
    if (s.Length == 0 || (s[0] != 'm' && s[0] != 's')) return false;
    string[] p = s.Split(' ');
    if (p.Length != 3 || p[0].Length != 1) return true;
    int dx, dy;
    System.Globalization.NumberStyles sign = System.Globalization.NumberStyles.AllowLeadingSign;
    System.Globalization.CultureInfo plain = System.Globalization.CultureInfo.InvariantCulture;
    if (!int.TryParse(p[1], sign, plain, out dx) || !int.TryParse(p[2], sign, plain, out dy)) return true;
    try { if (s[0] == 'm') Move(dx, dy); else Scroll(dx, dy); } catch (InvalidOperationException) { }
    return true;
  }
  public static void Button(bool right, bool down) {
    uint f = right ? (down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP) : (down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP);
    if (!Send(new INPUT[] { Mouse(0, 0, 0, f) })) throw new InvalidOperationException("button blocked");
  }
  // Modifiers down first (in order), then the key, then the modifiers up in reverse. The modifiers are released even if something fails.
  public static void Tap(ushort[] mods, ushort vk) {
    int n = 0;
    try {
      foreach (ushort m in mods) { if (!VkEvent(m, false)) throw new InvalidOperationException("key blocked"); n++; System.Threading.Thread.Sleep(15); }
      if (!VkEvent(vk, false)) throw new InvalidOperationException("key blocked");
      VkEvent(vk, true);
    } finally {
      for (int i = n - 1; i >= 0; i--) { VkEvent(mods[i], true); System.Threading.Thread.Sleep(15); }
    }
  }
  // Every UTF-16 unit goes in as a Unicode key down and up, so Arabic and surrogate pairs work. Newline is Enter, tab is Tab;
  // NUL, other control characters and lone surrogates are skipped.
  public static void TypeText(string s) {
    ushort[] none = new ushort[0];
    for (int i = 0; i < s.Length; i++) {
      char c = s[i];
      if (c == '\r') { if (i + 1 < s.Length && s[i + 1] == '\n') i++; Tap(none, 0x0D); }
      else if (c == '\n') Tap(none, 0x0D);
      else if (c == '\t') Tap(none, 0x09);
      else if (c < ' ' || c == (char)0x7F) continue;
      else if (char.IsHighSurrogate(c)) {
        if (i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { TypeUnit(c); TypeUnit(s[i + 1]); i++; }
      }
      else if (char.IsLowSurrogate(c)) continue;
      else TypeUnit(c);
    }
  }
  // Lets go of any modifier that is down (left and right) and of both mouse buttons.
  public static void ReleaseAll() {
    foreach (ushort vk in new ushort[] { 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C }) {
      if ((GetAsyncKeyState(vk) & 0x8000) != 0) VkEvent(vk, true);
    }
    // Only a button that is really down gets an up: a lone right-button-up opens a context menu, and a stray left-up can end a drag the owner is doing.
    // GetAsyncKeyState reports the physical buttons (UNVERIFIED how this pairs with MOUSEEVENTF_* when the buttons are swapped).
    if ((GetAsyncKeyState(0x01) & 0x8000) != 0) Send(new INPUT[] { Mouse(0, 0, 0, MOUSEEVENTF_LEFTUP) });
    if ((GetAsyncKeyState(0x02) & 0x8000) != 0) Send(new INPUT[] { Mouse(0, 0, 0, MOUSEEVENTF_RIGHTUP) });
  }
}
"@

# Virtual-key codes for exactly the allow-list.
$Vk = @{
  'a' = 0x41; 'b' = 0x42; 'c' = 0x43; 'd' = 0x44; 'e' = 0x45; 'f' = 0x46; 'g' = 0x47; 'h' = 0x48
  'i' = 0x49; 'j' = 0x4A; 'k' = 0x4B; 'l' = 0x4C; 'm' = 0x4D; 'n' = 0x4E; 'o' = 0x4F; 'p' = 0x50
  'q' = 0x51; 'r' = 0x52; 's' = 0x53; 't' = 0x54; 'u' = 0x55; 'v' = 0x56; 'w' = 0x57; 'x' = 0x58
  'y' = 0x59; 'z' = 0x5A; '0' = 0x30; '1' = 0x31; '2' = 0x32; '3' = 0x33; '4' = 0x34; '5' = 0x35
  '6' = 0x36; '7' = 0x37; '8' = 0x38; '9' = 0x39; 'Space' = 0x20; 'Enter' = 0x0D; 'Tab' = 0x09; 'Esc' = 0x1B
  'Backspace' = 0x08; 'Delete' = 0x2E; 'Up' = 0x26; 'Down' = 0x28; 'Left' = 0x25; 'Right' = 0x27; 'Home' = 0x24; 'End' = 0x23
  'PageUp' = 0x21; 'PageDown' = 0x22; 'F1' = 0x70; 'F2' = 0x71; 'F3' = 0x72; 'F4' = 0x73; 'F5' = 0x74; 'F6' = 0x75
  'F7' = 0x76; 'F8' = 0x77; 'F9' = 0x78; 'F10' = 0x79; 'F11' = 0x7A; 'F12' = 0x7B
}
$ModVk = @{ 'ctrl' = 0x11; 'alt' = 0x12; 'shift' = 0x10; 'win' = 0x5B }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $id = 0
  $reply = $false
  try {
    if ([Inp]::Line($line)) { continue }
    $r = $line | ConvertFrom-Json
    $id = $r.id
    switch ($r.op) {
      'btn'     { [Inp]::Button(([string]$r.b -eq 'right'), ([bool]$r.down)) }
      'key'     {
        $reply = $true
        $k = [string]$r.key
        if (-not $Vk.ContainsKey($k)) { throw 'That key is not supported.' }
        $mods = New-Object 'System.Collections.Generic.List[uint16]'
        foreach ($m in @($r.mods)) { if ($m) { if (-not $ModVk.ContainsKey([string]$m)) { throw 'That modifier is not supported.' }; $mods.Add([uint16]$ModVk[[string]$m]) } }
        [Inp]::Tap($mods.ToArray(), [uint16]$Vk[$k])
      }
      'text'    { $reply = $true; [Inp]::TypeText([string]$r.text) }
      'release' { $reply = $true; [Inp]::ReleaseAll() }
      default   { throw 'Unknown operation.' }
    }
    if ($reply) { [Console]::Out.WriteLine((@{ id = $id; ok = $true } | ConvertTo-Json -Compress)) }
  } catch {
    if ($reply) { [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress)) }
  }
  [Console]::Out.Flush()
}
# stdin closed (the agent quit or crashed): let go of anything still held
try { [Inp]::ReleaseAll() } catch { }
`;
