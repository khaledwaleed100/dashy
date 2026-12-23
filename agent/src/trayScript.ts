// The icon beside the clock: its OWN powershell.exe (see tray.ts). It writes one line per click (ready, open, pair,
// quit), takes "icon <path>" and "balloon <text>" lines on stdin, and takes the icon away and exits when stdin closes.
// UNVERIFIED on real hardware. The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it,
// and the closing quote-at sits at column 0.
export const TRAY_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$source = @"
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class Tray {
  static Stream output;
  static NotifyIcon icon;
  static Control ui;

  static void Say(string line) {
    try {
      byte[] bytes = Encoding.ASCII.GetBytes(line + "\n");
      output.Write(bytes, 0, bytes.Length);
      output.Flush();
    } catch (Exception) { Quit(); }
  }

  static void Quit() {
    if (icon != null) { icon.Visible = false; icon.Dispose(); icon = null; }
    Environment.Exit(0);
  }

  static void Take(string line) {
    if (icon == null) return;
    if (line.StartsWith("icon ")) {
      try {
        Icon own = Icon.ExtractAssociatedIcon(line.Substring(5));
        if (own != null) icon.Icon = own;
      } catch (Exception) { } // the plain Windows icon stays
    }
    else if (line.StartsWith("balloon ")) icon.ShowBalloonTip(5000, "Dashy", line.Substring(8), ToolTipIcon.None);
  }

  static void Read() {
    try {
      StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
      string line;
      while ((line = input.ReadLine()) != null) {
        string text = line;
        ui.BeginInvoke((MethodInvoker)delegate { Take(text); });
      }
    } catch (Exception) { }
    try { ui.Invoke((MethodInvoker)delegate { Quit(); }); } catch (Exception) { Environment.Exit(0); }
  }

  public static void Run() {
    output = Console.OpenStandardOutput();
    ui = new Control();
    IntPtr handle = ui.Handle; // made on this thread, so the reader can post to it
    ContextMenuStrip menu = new ContextMenuStrip();
    menu.Items.Add("Open").Click += delegate { Say("open"); };
    menu.Items.Add("Pair a phone").Click += delegate { Say("pair"); };
    menu.Items.Add("Quit").Click += delegate { Say("quit"); };
    icon = new NotifyIcon();
    icon.Icon = SystemIcons.Application;
    icon.Text = "Dashy";
    icon.ContextMenuStrip = menu;
    icon.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Say("open"); };
    icon.BalloonTipClicked += delegate { Say("open"); };
    icon.Visible = true;
    Thread reader = new Thread(Read);
    reader.IsBackground = true;
    reader.Start();
    Say("ready");
    Application.Run();
    GC.KeepAlive(handle);
  }
}
"@
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms, System.Drawing
[Tray]::Run()
`;
