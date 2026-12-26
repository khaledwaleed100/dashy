// The icon beside the clock, the panel it opens (trayPanel.cs, named by DASHY_PANEL) and the optional widget: their
// OWN powershell.exe (see tray.ts). It writes one line per event (ready, open, pair, quit, balloon <tag>,
// widget-open, widget-closed, widget-moved <x> <y>, panel-open, panel-closed, panel <action> [id]), takes
// "icon <path>", "balloon <tag or -> <text>", "widget on <x> <y> | off | connected | alone" and "panel <state>"
// lines on stdin, and takes the icon away and exits when stdin closes.
// UNVERIFIED on real hardware. The C# targets Windows PowerShell 5.1 (C# 5): no dollar signs or backticks inside it,
// and the closing quote-at sits at column 0.
export const TRAY_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$source = @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// The widget: a small pill on top of the desktop that says whether a phone is connected. It never takes the keyboard.
public class Pill : Form {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }

  readonly float scale;
  readonly System.Windows.Forms.Timer watch = new System.Windows.Forms.Timer();
  readonly System.Windows.Forms.Timer menuWatch = new System.Windows.Forms.Timer();
  readonly ContextMenuStrip menu = new ContextMenuStrip();
  Point downMouse, downPlace;
  bool down, dragged, over, light = true, connected;
  int away;

  public Pill(bool isConnected, bool placed, int x, int y) {
    connected = isConnected;
    using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    StartPosition = FormStartPosition.Manual;
    AutoScaleMode = AutoScaleMode.None;
    DoubleBuffered = true;
    Text = "Rabtix";
    Size = new Size(Px(170), Px(36));
    Location = placed ? new Point(x, y) : Corner();
    KeepOnScreen();
    using (GraphicsPath path = new GraphicsPath()) {
      path.AddArc(0, 0, Height, Height, 90, 180);
      path.AddArc(Width - Height, 0, Height, Height, 270, 180);
      path.CloseFigure();
      Region = new Region(path);
    }
    menu.Items.Add("Open Rabtix").Click += delegate { Tray.Say("widget-open"); };
    menu.Items.Add("Hide this").Click += delegate { Tray.HideWidget(); };
    // the menu has no focus to lose, so it closes itself once the mouse has been elsewhere for a moment
    menuWatch.Interval = 500;
    menuWatch.Tick += delegate {
      if (!menu.Visible) { menuWatch.Stop(); return; }
      if (menu.Bounds.Contains(Cursor.Position) || Bounds.Contains(Cursor.Position)) away = 0;
      else if (++away >= 4) menu.Close();
    };
    watch.Interval = 2000;
    watch.Tick += delegate { try { Look(); } catch (Exception) { } };
    watch.Start();
    Look();
  }

  int Px(int n) { return (int)Math.Round(n * scale); }

  public bool Connected { set { connected = value; Invalidate(); } }

  Point Corner() {
    Rectangle area = Screen.PrimaryScreen.WorkingArea;
    return new Point(area.Right - Width - Px(16), area.Bottom - Height - Px(16));
  }

  // a screen that was unplugged must not take the widget with it
  void KeepOnScreen() {
    Point middle = new Point(Left + Width / 2, Top + Height / 2);
    foreach (Screen s in Screen.AllScreens) if (s.Bounds.Contains(middle)) return;
    Location = Corner();
  }

  // Slides, films and games: another program's window covering the whole screen the widget is on.
  bool Covered() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero || h == Handle || h == GetShellWindow()) return false;
    StringBuilder name = new StringBuilder(64);
    GetClassName(h, name, name.Capacity);
    string kind = name.ToString();
    if (kind == "Progman" || kind == "WorkerW" || kind == "Shell_TrayWnd") return false;
    if (IsZoomed(h) && (GetWindowLong(h, -16) & 0x00C00000) == 0x00C00000) return false; // maximised, not full screen
    RECT r;
    if (!GetWindowRect(h, out r)) return false;
    Rectangle all = Screen.FromRectangle(Bounds).Bounds;
    return r.Left <= all.Left && r.Top <= all.Top && r.Right >= all.Right && r.Bottom >= all.Bottom;
  }

  void Look() {
    object value = Microsoft.Win32.Registry.GetValue("HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "AppsUseLightTheme", 1);
    bool now = !(value is int) || (int)value != 0;
    if (now != light) { light = now; Invalidate(); }
    if (!down) KeepOnScreen();
    bool show = !Covered();
    if (show != Visible) Visible = show;
  }

  protected override bool ShowWithoutActivation { get { return true; } }

  protected override CreateParams CreateParams {
    get {
      CreateParams p = base.CreateParams;
      p.ExStyle |= 0x00000008 | 0x00000080 | 0x08000000; // on top, not in Alt+Tab, never activated
      return p;
    }
  }

  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x21) { m.Result = (IntPtr)3; return; } // a click does not activate
    base.WndProc(ref m);
  }

  Rectangle Cross() { return new Rectangle(Width - Px(32), 0, Px(32), Height); }

  protected override void OnPaint(PaintEventArgs e) {
    Graphics g = e.Graphics;
    g.SmoothingMode = SmoothingMode.AntiAlias;
    Color ink = light ? Color.FromArgb(28, 28, 30) : Color.FromArgb(242, 242, 247);
    g.Clear(light ? Color.FromArgb(250, 250, 252) : Color.FromArgb(38, 38, 42));
    using (Brush dot = new SolidBrush(connected ? Color.FromArgb(36, 161, 72) : Color.FromArgb(142, 142, 147)))
      g.FillEllipse(dot, Px(15), Height / 2 - Px(5), Px(10), Px(10));
    using (Font font = new Font("Segoe UI", 13 * scale, GraphicsUnit.Pixel))
    using (Brush brush = new SolidBrush(ink)) {
      StringFormat middle = new StringFormat();
      middle.LineAlignment = StringAlignment.Center;
      g.DrawString(connected ? "Phone connected" : "No phone", font, brush, new RectangleF(Px(32), 0, Width - Px(56), Height), middle);
      if (over) {
        middle.Alignment = StringAlignment.Center;
        g.DrawString("\u00D7", font, brush, Cross(), middle);
      }
      middle.Dispose();
    }
  }

  protected override void OnMouseEnter(EventArgs e) { over = true; Invalidate(); base.OnMouseEnter(e); }
  protected override void OnMouseLeave(EventArgs e) { over = false; Invalidate(); base.OnMouseLeave(e); }

  protected override void OnMouseDown(MouseEventArgs e) {
    if (e.Button != MouseButtons.Left) return;
    down = true;
    dragged = false;
    downMouse = Cursor.Position;
    downPlace = Location;
  }

  protected override void OnMouseMove(MouseEventArgs e) {
    if (!down) return;
    Point now = Cursor.Position;
    int dx = now.X - downMouse.X, dy = now.Y - downMouse.Y;
    if (Math.Abs(dx) >= 5 || Math.Abs(dy) >= 5) dragged = true;
    if (dragged) Location = new Point(downPlace.X + dx, downPlace.Y + dy);
  }

  protected override void OnMouseUp(MouseEventArgs e) {
    if (e.Button == MouseButtons.Right) { away = 0; menu.Show(Cursor.Position); menuWatch.Start(); return; }
    if (e.Button != MouseButtons.Left || !down) return;
    down = false;
    if (dragged) { KeepOnScreen(); Tray.Say("widget-moved " + Left + " " + Top); }
    else if (Cross().Contains(e.Location)) Tray.HideWidget();
    else Tray.Say("widget-open");
  }

  protected override void Dispose(bool disposing) {
    if (disposing) { watch.Dispose(); menuWatch.Dispose(); menu.Dispose(); }
    base.Dispose(disposing);
  }
}

// The panel by the clock, as the tray sees it. It is made from trayPanel.cs, which may be missing or not compile.
public abstract class Flyout : Form {
  public abstract bool OpenOrJustShut { get; }
  public abstract void Open();
  public abstract void Shut();
  public abstract void Take(string state);
}

public static class Tray {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  static Stream output;
  static NotifyIcon icon;
  static Control ui;
  static Pill pill;
  static Flyout panel;
  static bool wasOpen;
  static bool connected;
  static string tag = "-";

  // on the next turn of the message loop, so a widget is never disposed from inside its own event
  public static void HideWidget() {
    Say("widget-closed");
    ui.BeginInvoke((MethodInvoker)delegate { DropWidget(); });
  }

  static void DropWidget() {
    Pill old = pill;
    pill = null;
    if (old == null) return;
    try { old.Dispose(); } catch (Exception) { }
  }

  // Whatever goes wrong in here, the icon beside the clock stays.
  static void Widget(string what) {
    try {
      if (what == "connected" || what == "alone") {
        connected = what == "connected";
        if (pill != null) pill.Connected = connected;
      } else if (what == "off") DropWidget();
      else if (what.StartsWith("on ") && pill == null) {
        string[] place = what.Substring(3).Split(' ');
        int x = 0, y = 0;
        bool placed = place.Length == 2 && int.TryParse(place[0], out x) && int.TryParse(place[1], out y);
        pill = new Pill(connected, placed, x, y);
      }
    } catch (Exception) { DropWidget(); }
  }

  public static void Say(string line) {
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
        string from = line.Substring(5);
        // an .ico holds the exact size the taskbar wants, so nothing is scaled
        Icon own = from.EndsWith(".ico", StringComparison.OrdinalIgnoreCase) ? new Icon(from, SystemInformation.SmallIconSize) : Icon.ExtractAssociatedIcon(from);
        if (own != null) icon.Icon = own;
      } catch (Exception) { } // the plain Windows icon stays
    }
    else if (line.StartsWith("balloon ")) {
      string rest = line.Substring(8);
      int space = rest.IndexOf(' ');
      if (space < 0 || space == rest.Length - 1) return;
      tag = rest.Substring(0, space);
      icon.ShowBalloonTip(5000, "Rabtix", rest.Substring(space + 1), ToolTipIcon.None);
    }
    else if (line.StartsWith("widget ")) Widget(line.Substring(7));
    else if (line.StartsWith("panel ") && panel != null) {
      try { panel.Take(line.Substring(6)); } catch (Exception) { }
    }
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

  // A click opens the panel, or closes it. Without a panel it opens the window, as before.
  static void Click() {
    if (panel == null) { Say("open"); return; }
    try {
      if (wasOpen) panel.Shut();
      else panel.Open();
    } catch (Exception) { Say("open"); }
  }

  static void MakePanel() {
    try {
      Type made = typeof(Tray).Assembly.GetType("Rabtix.Panel");
      if (made != null) panel = (Flyout)Activator.CreateInstance(made);
    } catch (Exception) { panel = null; }
  }

  public static void Run() {
    try { SetProcessDPIAware(); } catch (Exception) { }
    // an error nobody caught must not end the helper or show a .NET window
    Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
    Application.ThreadException += delegate { DropWidget(); };
    output = Console.OpenStandardOutput();
    ui = new Control();
    IntPtr handle = ui.Handle; // made on this thread, so the reader can post to it
    ContextMenuStrip menu = new ContextMenuStrip();
    menu.Items.Add("Open").Click += delegate { Say("open"); };
    menu.Items.Add("Pair a phone").Click += delegate { Say("pair"); };
    menu.Items.Add("Quit").Click += delegate { Say("quit"); };
    icon = new NotifyIcon();
    icon.Icon = SystemIcons.Application;
    icon.Text = "Rabtix";
    icon.ContextMenuStrip = menu;
    // pressing the icon takes the focus off an open panel, which shuts it: so look at it on the way down
    icon.MouseDown += delegate { wasOpen = panel != null && panel.OpenOrJustShut; };
    icon.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Click(); };
    icon.MouseDoubleClick += delegate(object sender, MouseEventArgs e) {
      if (e.Button != MouseButtons.Left || panel == null) return;
      panel.Shut();
      Say("open");
    };
    icon.BalloonTipClicked += delegate { Say(tag == "-" ? "open" : "balloon " + tag); };
    icon.Visible = true;
    MakePanel(); // once, hidden: opening it is then immediate
    Thread reader = new Thread(Read);
    reader.IsBackground = true;
    reader.Start();
    Say("ready");
    Application.Run();
    GC.KeepAlive(handle);
  }
}
"@
$refs = 'System.Windows.Forms', 'System.Drawing'
try {
  Add-Type -TypeDefinition ($source + [Environment]::NewLine + [IO.File]::ReadAllText($env:DASHY_PANEL)) -ReferencedAssemblies $refs
} catch {
  Add-Type -TypeDefinition $source -ReferencedAssemblies $refs
}
[Tray]::Run()
`;
