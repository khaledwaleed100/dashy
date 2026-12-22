// The resident watcher for Windows: says when the laptop sleeps, wakes or shuts down, and how its battery is.
// Its OWN powershell.exe (see powerWatch.ts), never the shared helper. It writes one line per event to stdout
// (sleep, resume, shutdown, "power <0|1> <percent|->" or "power unknown") and exits when stdin closes.
// UNVERIFIED on real hardware: written from the documented user32 messages and kernel32 calls, not run here.
// It takes the window messages itself, with a hidden top-level window on its own message loop: that is where Windows
// sends them, at once. (A message-only window gets no broadcasts; SystemEvents in a console process is less sure.)
// The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it, and the closing quote-at sits at column 0.
export const POWER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public sealed class PowerWatch : NativeWindow {
  [StructLayout(LayoutKind.Sequential)]
  struct SystemPowerStatus {
    public byte ACLineStatus;
    public byte BatteryFlag;
    public byte BatteryLifePercent;
    public byte SystemStatusFlag;
    public int BatteryLifeTime;
    public int BatteryFullLifeTime;
  }
  [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SystemPowerStatus status);
  [DllImport("kernel32.dll")] static extern bool SetProcessShutdownParameters(uint level, uint flags);
  // Modern Standby laptops tell only the windows that asked (Windows 8 and newer).
  [DllImport("user32.dll")] static extern IntPtr RegisterSuspendResumeNotification(IntPtr recipient, int flags);
  [DllImport("user32.dll")] static extern bool UnregisterSuspendResumeNotification(IntPtr handle);

  const int WM_QUERYENDSESSION = 0x11;
  const int WM_ENDSESSION = 0x16;
  const int WM_POWERBROADCAST = 0x218;
  const int PBT_APMSUSPEND = 0x4;
  const int PBT_APMRESUMESUSPEND = 0x7;
  const int PBT_APMPOWERSTATUSCHANGE = 0xA;
  const int PBT_APMRESUMEAUTOMATIC = 0x12;
  // Signing out (ENDSESSION_LOGOFF) or an installer closing programs (ENDSESSION_CLOSEAPP) is not the laptop shutting down.
  const long NOT_SHUTDOWN = 0x80000001L;
  // How long Windows is kept waiting after a sleep or shutdown line, so that the agent can send it on. Never a refusal.
  const int Hold = 700;

  // The same notice can arrive twice, once because it was asked for: the second one within this long is not news.
  const int Twice = 10000;
  // Still running this long after Windows said it was ending: it did not, so the next shutdown counts again.
  const int Survived = 60000;

  static Stream output;
  static IntPtr registration;
  bool asleep;
  bool ending;
  bool ended;
  bool woke;
  int sleptAt;
  int wokeAt;
  int endedAt;

  static void Say(string line) {
    try {
      byte[] bytes = Encoding.ASCII.GetBytes(line + "\n");
      output.Write(bytes, 0, bytes.Length);
      output.Flush();
    } catch (Exception) { Quit(); }
  }

  static void Quit() {
    if (registration != IntPtr.Zero) UnregisterSuspendResumeNotification(registration);
    Environment.Exit(0);
  }

  // 255 means Windows does not know; flag 128 means there is no battery. Nothing unsure is passed on as a value.
  static void SayPower() {
    SystemPowerStatus s;
    if (!GetSystemPowerStatus(out s) || s.ACLineStatus > 1 || s.BatteryFlag == 255) { Say("power unknown"); return; }
    string percent = "-";
    if ((s.BatteryFlag & 128) == 0) {
      if (s.BatteryLifePercent > 100) { Say("power unknown"); return; }
      percent = s.BatteryLifePercent.ToString();
    }
    Say("power " + s.ACLineStatus.ToString() + " " + percent);
  }

  void ShuttingDown(long reason) {
    if (ended && unchecked(Environment.TickCount - endedAt) > Survived) { ending = false; ended = false; }
    if (ending || (reason & NOT_SHUTDOWN) != 0) return;
    ending = true;
    Say("shutdown");
    Thread.Sleep(Hold);
  }

  void Woke() {
    if (!asleep && woke && unchecked(Environment.TickCount - wokeAt) < Twice) return;
    asleep = false;
    woke = true;
    wokeAt = Environment.TickCount;
    Say("resume");
    SayPower();
  }

  protected override void WndProc(ref Message m) {
    if (m.Msg == WM_QUERYENDSESSION) {
      // The earliest notice there is. If somebody then cancels, WM_ENDSESSION comes with 0 and the next one counts again.
      ShuttingDown(m.LParam.ToInt64());
      m.Result = new IntPtr(1);
      return;
    }
    if (m.Msg == WM_ENDSESSION) {
      if (m.WParam == IntPtr.Zero) { ending = false; ended = false; }
      else {
        ShuttingDown(m.LParam.ToInt64());
        ended = true;
        endedAt = Environment.TickCount;
      }
      m.Result = IntPtr.Zero;
      return;
    }
    if (m.Msg == WM_POWERBROADCAST) {
      long what = m.WParam.ToInt64();
      if (what == PBT_APMSUSPEND) {
        if (!asleep || unchecked(Environment.TickCount - sleptAt) >= Twice) {
          asleep = true;
          sleptAt = Environment.TickCount;
          Say("sleep");
          Thread.Sleep(Hold);
        }
      }
      else if (what == PBT_APMRESUMEAUTOMATIC) Woke();
      else if (what == PBT_APMRESUMESUSPEND && asleep) Woke();
      else if (what == PBT_APMPOWERSTATUSCHANGE) SayPower();
      m.Result = new IntPtr(1);
      return;
    }
    base.WndProc(ref m);
  }

  static void WaitForEnd() {
    try {
      Stream input = Console.OpenStandardInput();
      byte[] buffer = new byte[64];
      while (input.Read(buffer, 0, buffer.Length) > 0) { }
    } catch (Exception) { }
    Quit();
  }

  public static void Run() {
    output = Console.OpenStandardOutput();
    Thread reader = new Thread(WaitForEnd);
    reader.IsBackground = true;
    reader.Start();
    // Asked about a shutdown before the agent is closed (programs start at 0x280, higher goes first).
    SetProcessShutdownParameters(0x3FF, 0);
    PowerWatch window = new PowerWatch();
    window.CreateHandle(new CreateParams());
    try { registration = RegisterSuspendResumeNotification(window.Handle, 0); } // 0: tell this window
    catch (EntryPointNotFoundException) { } // older Windows: the broadcasts are all there is
    System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    timer.Interval = 60000;
    timer.Tick += delegate { SayPower(); };
    timer.Start();
    SayPower();
    Application.Run();
    GC.KeepAlive(window);
    GC.KeepAlive(timer);
  }
}
"@
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms
[PowerWatch]::Run()
`;
