// The panel by the clock. trayScript.ts's helper reads this file and compiles it with its own C#; panel.ts decides
// what it says (one line: records split by U+001E, fields by U+001F) and what its buttons do.
// Windows PowerShell 5.1 compiles it: C# 5. Kept ASCII. Sizes are in pixels at 100% scaling, and Px() scales them.
// UNVERIFIED on real hardware.
namespace Rabtix {
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// The colours of the window's themes (ui/page/app.css).
public class Palette {
  public Color Back, Text, Dim, Accent, OnAccent, Glow, Loose, Button, Line;
  public static Palette Of(string theme, bool light) {
    Palette p;
    if (theme == "sand") p = light ? Make(0xfbf6f0, 0x2a211a, 0x54483e, 0x9c3a12, 0xffffff, 0xf7a064, 0xb56a2c, 110) : Make(0x241c16, 0xfbf3ea, 0xc8b7a7, 0xffab76, 0x2b1305, 0xf7a064, 0xc48c62, 50);
    else if (theme == "violet") p = light ? Make(0xf9f8fd, 0x1c1533, 0x4a4268, 0x5b36c9, 0xffffff, 0xa78bfa, 0x2a8fb0, 85) : Make(0x171329, 0xf4f0ff, 0xb4accf, 0xc4b5fd, 0x1a1040, 0xc4b5fd, 0x67e8f9, 55);
    else if (theme == "ice") p = light ? Make(0xf6fbfd, 0x0b2130, 0x37535f, 0x075e7d, 0xffffff, 0x8be9fd, 0xc4566a, 110) : Make(0x0f1b26, 0xecf8ff, 0x8fb0c4, 0x8be9fd, 0x04202a, 0x8be9fd, 0xfda4af, 50);
    else p = light ? Make(0xf6fbfa, 0x0f201f, 0x3f5654, 0x0b5d55, 0xffffff, 0x40c4b2, 0x2f6fc4, 85) : Make(0x121a29, 0xeef6ff, 0xa3b6cc, 0x5eead4, 0x04201c, 0x5eead4, 0x7aa7ff, 50);
    p.Button = light ? Mix(p.Back, Color.White, 0.6f) : Mix(p.Back, p.Text, 0.06f);
    p.Line = Mix(p.Back, p.Text, 0.13f);
    return p;
  }
  static Palette Make(int back, int text, int dim, int accent, int onAccent, int glow, int loose, int glowAlpha) {
    Palette p = new Palette();
    p.Back = Rgb(back); p.Text = Rgb(text); p.Dim = Rgb(dim); p.Accent = Rgb(accent); p.OnAccent = Rgb(onAccent);
    p.Glow = Color.FromArgb(glowAlpha, Rgb(glow)); p.Loose = Rgb(loose);
    return p;
  }
  static Color Rgb(int v) { return Color.FromArgb((v >> 16) & 255, (v >> 8) & 255, v & 255); }
  public static Color Mix(Color a, Color b, float part) {
    return Color.FromArgb((int)(a.R + (b.R - a.R) * part), (int)(a.G + (b.G - a.G) * part), (int)(a.B + (b.B - a.B) * part));
  }
}

// A real button (keyboard, screen readers) that paints itself.
public class Flat : Button {
  readonly Panel panel;
  public bool Primary, Centre;
  bool over;

  public Flat(Panel owner, string text) {
    panel = owner;
    Text = text;
    AccessibleName = text;
    UseMnemonic = false;
    SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
  }

  protected override void OnMouseEnter(EventArgs e) { over = true; Invalidate(); base.OnMouseEnter(e); }
  protected override void OnMouseLeave(EventArgs e) { over = false; Invalidate(); base.OnMouseLeave(e); }

  protected override void OnPaint(PaintEventArgs e) {
    Graphics g = e.Graphics;
    Palette p = panel.Colours;
    g.TranslateTransform(-Left, -Top);
    panel.PaintBack(g);
    g.ResetTransform();
    Color fill = Primary ? p.Accent : p.Button;
    if (over && Enabled) fill = Palette.Mix(fill, p.Text, 0.08f);
    Color ink = Primary ? p.OnAccent : p.Text;
    Color edge = Primary ? fill : p.Line;
    if (!Enabled) {
      fill = Palette.Mix(fill, p.Back, 0.45f);
      edge = Palette.Mix(edge, p.Back, 0.45f);
      ink = Palette.Mix(ink, fill, 0.4f);
    }
    g.SmoothingMode = SmoothingMode.AntiAlias;
    using (GraphicsPath path = Round(new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f), panel.Px(12))) {
      using (Brush b = new SolidBrush(fill)) g.FillPath(b, path);
      using (Pen pen = new Pen(edge)) g.DrawPath(pen, path);
    }
    if (Focused && ShowFocusCues)
      using (GraphicsPath ring = Round(new RectangleF(3, 3, Width - 7, Height - 7), panel.Px(9)))
      using (Pen pen = new Pen(Primary ? p.OnAccent : p.Accent, panel.Px(2))) g.DrawPath(pen, ring);
    int pad = Centre ? 0 : panel.Px(16);
    Panel.Words(g, Text, panel.Bold, new Rectangle(pad, 0, Width - 2 * pad, Height), ink, Centre ? TextFormatFlags.HorizontalCenter : TextFormatFlags.Left, false);
  }

  static GraphicsPath Round(RectangleF r, float radius) {
    float d = radius * 2;
    GraphicsPath path = new GraphicsPath();
    path.AddArc(r.X, r.Y, d, d, 180, 90);
    path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
    path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    path.CloseFigure();
    return path;
  }
}

public class Panel : Flyout {
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string kind, string title);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int value, ref bool result, int ini);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attribute, ref int value, int size);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }

  const int Wide = 390, Edge = 18, Inner = 354, Columns = 39, Rows = 6;

  readonly Flat full, cancel, receive, decline, files, link, ring, add, quit;
  readonly Flat[] send = new Flat[2];
  readonly System.Windows.Forms.Timer motion = new System.Windows.Forms.Timer();
  readonly float dpi;
  float scale;
  Font plain, small, bold, heading, number, row;
  public Palette Colours = Palette.Of("mint", false);

  // what panel.ts last said
  string theme = "mint", mode = "system", head = "Rabtix", ringing = "off";
  bool photo, connected, canFiles, canLink, canRing, copiesOn;
  string[] offer, xfer, stats = { "-", "-", "-" };
  readonly List<string[]> copies = new List<string[]>();

  int hiddenAt = unchecked(Environment.TickCount - 100000), tick;
  int yXfer, yOffer, yStats, yCopies;

  public Panel() {
    using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) dpi = g.DpiX / 96f;
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
    AutoScaleMode = AutoScaleMode.None;
    DoubleBuffered = true;
    KeyPreview = true;
    Text = "Rabtix";
    AccessibleName = "Rabtix";

    full = Add("Full window", delegate { Tell("full", null); Shut(); });
    full.Centre = true;
    cancel = Add("Cancel", delegate { Once(cancel, "cancel", xfer); });
    cancel.Centre = true;
    receive = Add("Receive", delegate { Once(receive, "receive", offer); decline.Enabled = false; });
    receive.Primary = true;
    receive.Centre = true;
    decline = Add("Decline", delegate { Once(decline, "decline", offer); receive.Enabled = false; });
    decline.Centre = true;
    files = Add("Send files", delegate { Tell("files", null); Shut(); });
    link = Add("Send a link", delegate { Tell("link", null); Shut(); });
    ring = Add("Ring my phone", delegate { Tell("ring", null); });
    add = Add("Add a phone", delegate { Tell("add", null); Shut(); });
    for (int i = 0; i < send.Length; i++) {
      int at = i;
      send[i] = Add("Send", delegate { if (at < copies.Count) Once(send[at], "copy", copies[at]); });
      send[i].Centre = true;
    }

    // Pressed twice: once by mistake would cut the phone off, and stop a file halfway.
    quit = Add(QuitText, delegate {
      if (quit.Text == QuitText) { quit.Text = quit.AccessibleName = "Press again to quit"; quit.Invalidate(); }
      else { Shut(); Tray.Say("quit"); }
    });
    quit.Centre = true;

    motion.Interval = 100;
    motion.Tick += delegate { tick++; Invalidate(Box(Edge, yXfer, Inner, Rows * 9)); };
    Arrange();
    IntPtr made = Handle; // now, not at the first click
  }

  const string QuitText = "Quit Rabtix";

  Flat Add(string text, EventHandler click) {
    Flat b = new Flat(this, text);
    b.Click += click;
    b.TabIndex = Controls.Count;
    Controls.Add(b);
    return b;
  }

  static void Tell(string action, string id) { Tray.Say("panel " + action + (id == null ? "" : " " + id)); }

  // greyed until the next state, so a second click says nothing
  static void Once(Flat button, string action, string[] record) {
    if (record == null) return;
    button.Enabled = false;
    Tell(action, record[1]);
  }

  public int Px(int n) { return (int)Math.Round(n * scale); }
  Rectangle Box(int x, int y, int w, int h) { return new Rectangle(Px(x), Px(y), Px(w), Px(h)); }
  public Font Bold { get { return bold; } }

  // ---- opening and closing ----

  public override bool OpenOrJustShut { get { return Visible || unchecked(Environment.TickCount - hiddenAt) < 500; } }

  public override void Open() {
    quit.Text = quit.AccessibleName = QuitText;
    Arrange();
    Place();
    Show();
    Activate();
    try { SetForegroundWindow(Handle); } catch (Exception) { }
    Animate();
    Tray.Say("panel-open");
  }

  public override void Shut() {
    if (!Visible) return;
    hiddenAt = Environment.TickCount;
    motion.Stop();
    Hide();
    Tray.Say("panel-closed");
  }

  protected override void OnDeactivate(EventArgs e) { base.OnDeactivate(e); Shut(); }

  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Shut(); }
    base.OnFormClosing(e);
  }

  protected override bool ProcessCmdKey(ref Message m, Keys keys) {
    if (keys == Keys.Escape) { Shut(); return true; }
    return base.ProcessCmdKey(ref m, keys);
  }

  protected override CreateParams CreateParams {
    get {
      CreateParams p = base.CreateParams;
      p.ExStyle |= 0x00000080; // not in Alt+Tab
      p.ClassStyle |= 0x00020000; // a shadow
      return p;
    }
  }

  // The bottom right corner of the screen that holds the clock, clear of the taskbar wherever that is.
  void Place() {
    Screen screen = Screen.PrimaryScreen;
    Rectangle bar = Rectangle.Empty;
    try {
      IntPtr h = FindWindow("Shell_TrayWnd", null);
      RECT r;
      if (h != IntPtr.Zero && GetWindowRect(h, out r)) {
        bar = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
        screen = Screen.FromRectangle(bar);
      }
    } catch (Exception) { }
    Rectangle area = screen.WorkingArea, all = screen.Bounds;
    if (area == all && !bar.IsEmpty) { // a taskbar that hides itself: stay clear of where it slides out
      if (bar.Width >= bar.Height) {
        bool above = bar.Top + bar.Height / 2 < all.Top + all.Height / 2;
        area = Rectangle.FromLTRB(all.Left, above ? all.Top + bar.Height : all.Top, all.Right, above ? all.Bottom : all.Bottom - bar.Height);
      } else {
        bool before = bar.Left + bar.Width / 2 < all.Left + all.Width / 2;
        area = Rectangle.FromLTRB(before ? all.Left + bar.Width : all.Left, all.Top, before ? all.Right : all.Right - bar.Width, all.Bottom);
      }
    }
    int gap = Px(12);
    // on a right-to-left Windows the clock is at the left
    bool left = area.Left > all.Left || CultureInfo.CurrentUICulture.TextInfo.IsRightToLeft;
    Location = new Point(left ? area.Left + gap : area.Right - Width - gap, area.Top > all.Top ? area.Top + gap : area.Bottom - Height - gap);
  }

  // Loose pixels move only while the panel is open, something is moving, and Windows' animations are on.
  void Animate() {
    bool animate = true;
    try { SystemParametersInfo(0x1042, 0, ref animate, 0); } catch (Exception) { }
    motion.Enabled = Visible && animate && offer == null && xfer != null && xfer[6] == "1";
  }

  // ---- what to show ----

  public override void Take(string state) {
    offer = null; xfer = null; copiesOn = false;
    copies.Clear();
    foreach (string record in state.Split((char)30)) {
      string[] f = record.Split((char)31);
      if (f[0] == "look" && f.Length == 4) { theme = f[1]; mode = f[2]; photo = f[3] == "1"; }
      else if (f[0] == "head" && f.Length == 3) { head = f[1]; connected = f[2] == "1"; }
      else if (f[0] == "offer" && f.Length >= 4) offer = f;
      else if (f[0] == "xfer" && f.Length == 7) xfer = f;
      else if (f[0] == "can" && f.Length == 5) { canFiles = f[1] == "1"; canLink = f[2] == "1"; canRing = f[3] == "1"; ringing = f[4]; }
      else if (f[0] == "stats" && f.Length == 4) stats = new string[] { f[1], f[2], f[3] };
      else if (f[0] == "copies") copiesOn = true;
      else if (f[0] == "copy" && f.Length == 4 && copies.Count < send.Length) copies.Add(f);
    }
    int height = Height;
    Arrange();
    if (Visible && height != Height) Place();
    Animate();
  }

  bool Light() {
    if (photo || mode == "dark") return false;
    if (mode == "light") return true;
    try {
      object v = Microsoft.Win32.Registry.GetValue("HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "AppsUseLightTheme", 1);
      return !(v is int) || (int)v != 0;
    } catch (Exception) { return true; }
  }

  // Where everything goes, top to bottom; yOffer, yXfer and so on are what OnPaint draws at.
  void Arrange() {
    int y = 72;
    if (offer != null) { yOffer = y; y += 48 + 20 * (offer.Length - 4) + 10 + 44 + 12; }
    else if (xfer != null) { yXfer = y; y = 188; }
    int yButtons = y;
    yStats = y + 134;
    y = yStats + 54;
    if (copiesOn) { yCopies = y + 10; y = yCopies + 26 + Math.Max(1, copies.Count) * 52; }
    int yQuit = y + 12;
    int tall = yQuit + 36 + 16;

    // a short screen (a small laptop at 150%) gets a smaller panel rather than a cut one
    float wanted = dpi;
    try { wanted = Math.Min(dpi, (Screen.PrimaryScreen.WorkingArea.Height - 24) / (float)tall); } catch (Exception) { }
    if (wanted != scale) { scale = wanted; MakeFonts(); }
    Colours = Palette.Of(theme, Light());
    BackColor = Colours.Back;

    SuspendLayout();
    ClientSize = new Size(Px(Wide), Px(tall));
    full.Bounds = Box(261, Edge, 111, 40);
    Set(cancel, offer == null && xfer != null, true, Box(293, yXfer + 60, 79, 40));
    if (xfer != null) cancel.AccessibleName = "Cancel " + xfer[2];
    int answers = yOffer + 48 + (offer == null ? 0 : 20 * (offer.Length - 4)) + 10;
    Set(receive, offer != null, true, Box(Edge, answers, 173, 44));
    Set(decline, offer != null, true, Box(199, answers, 173, 44));
    files.Primary = offer == null;
    Set(files, true, canFiles, Box(Edge, yButtons, 173, 56));
    Set(link, true, canLink, Box(199, yButtons, 173, 56));
    ring.Text = ringing == "ringing" ? "Stop ringing" : ringing == "found" ? "Phone found" : "Ring my phone";
    ring.AccessibleName = ring.Text;
    Set(ring, true, canRing || ringing == "ringing", Box(Edge, yButtons + 64, 173, 56));
    Set(add, true, true, Box(199, yButtons + 64, 173, 56));
    for (int i = 0; i < send.Length; i++) {
      bool there = copiesOn && i < copies.Count;
      Set(send[i], there, there && copies[i][3] == "1", Box(305, yCopies + 32 + i * 52, 67, 40));
      if (there) send[i].AccessibleName = "Send " + copies[i][2];
    }
    quit.Bounds = Box(212, yQuit, 160, 36);
    ResumeLayout(false);

    AccessibleDescription = Summary();
    Border();
    Invalidate(true);
  }

  static void Set(Flat b, bool visible, bool enabled, Rectangle bounds) {
    b.Bounds = bounds;
    b.Visible = visible;
    b.Enabled = enabled;
  }

  string Summary() {
    string s = head + ". ";
    if (offer != null) s += offer[2] + ", " + string.Join(", ", offer, 3, offer.Length - 3) + ". ";
    else if (xfer != null) s += xfer[2] + ", " + xfer[3] + ". ";
    return s + "Processor " + stats[0] + ", graphics " + stats[1] + ", battery " + stats[2] + ".";
  }

  void MakeFonts() {
    Font[] old = { plain, small, bold, heading, number, row };
    plain = Make("Segoe UI", 14, FontStyle.Regular);
    small = Make("Segoe UI", 13, FontStyle.Regular);
    bold = Make("Segoe UI Semibold", 14, FontStyle.Regular);
    heading = Make("Segoe UI Semibold", 17, FontStyle.Regular);
    number = Make("Bahnschrift SemiBold Condensed", 34, FontStyle.Bold);
    row = Make("Segoe UI", 15, FontStyle.Regular);
    foreach (Font f in old) if (f != null) f.Dispose();
  }

  Font Make(string family, int size, FontStyle style) {
    Font f = new Font(family, size * scale, style, GraphicsUnit.Pixel);
    if (f.Name == family) return f;
    f.Dispose();
    return new Font("Segoe UI", size * scale, style, GraphicsUnit.Pixel);
  }

  // Windows 11 rounds the corners; Windows 10 says no to both and stays square.
  void Border() {
    if (!IsHandleCreated) return;
    try {
      int round = 2, colour = Colours.Line.R | (Colours.Line.G << 8) | (Colours.Line.B << 16);
      DwmSetWindowAttribute(Handle, 33, ref round, 4);
      DwmSetWindowAttribute(Handle, 34, ref colour, 4);
    } catch (Exception) { }
  }

  // ---- painting ----

  public void PaintBack(Graphics g) {
    using (Brush b = new SolidBrush(Colours.Back)) g.FillRectangle(b, 0, 0, Width, Height);
    using (GraphicsPath path = new GraphicsPath()) {
      path.AddEllipse(-Px(240), -Px(170), Px(520), Px(340));
      using (PathGradientBrush glow = new PathGradientBrush(path)) {
        glow.CenterPoint = new PointF(Px(20), 0);
        glow.CenterColor = Colours.Glow;
        glow.SurroundColors = new Color[] { Color.FromArgb(0, Colours.Glow) };
        g.FillPath(glow, path);
      }
    }
  }

  // Names come from the phone and the clipboard: drawn as they are, one line, cut with dots.
  public static void Words(Graphics g, string text, Font font, Rectangle box, Color colour, TextFormatFlags side, bool name) {
    TextFormatFlags flags = side | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding | TextFormatFlags.VerticalCenter;
    if (name) foreach (char c in text) {
      if (!char.IsLetter(c)) continue;
      if ((c >= 0x0590 && c <= 0x08FF) || (c >= 0xFB1D && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF)) flags |= TextFormatFlags.RightToLeft;
      break;
    }
    TextRenderer.DrawText(g, text, font, box, colour, flags);
  }

  void Write(Graphics g, string text, Font font, int x, int y, int w, int h, Color colour) {
    Words(g, text, font, Box(x, y, w, h), colour, TextFormatFlags.Left, false);
  }

  void WriteName(Graphics g, string text, Font font, int x, int y, int w, int h, Color colour) {
    Words(g, text, font, Box(x, y, w, h), colour, TextFormatFlags.Left, true);
  }

  // Rabtix's icon: the laptop, seen through the phone, with an orange D. The D is grey while no phone is connected.
  void Logo(Graphics g, int x, int y) {
    float k = Px(28) / 49.5f;
    Color ink = Colours.Text, far = Palette.Mix(Colours.Back, ink, 0.62f), glass = Palette.Mix(Colours.Back, ink, 0.14f);
    SmoothingMode was = g.SmoothingMode;
    g.SmoothingMode = SmoothingMode.AntiAlias;
    using (GraphicsPath laptop = Curved(new RectangleF(x + 1.5f * k, y + 9.5f * k, 39 * k, 26.5f * k), 4.5f * k))
    using (GraphicsPath stand = Curved(new RectangleF(x, y + 39 * k, 24 * k, 3.6f * k), 1.7f * k))
    using (GraphicsPath phone = Curved(new RectangleF(x + 20.3f * k, y + 1.5f * k, 26.9f * k, 46.5f * k), 6.5f * k))
    using (GraphicsPath letter = new GraphicsPath())
    using (Pen back = new Pen(far, 2.8f * k))
    using (Pen through = new Pen(Palette.Mix(glass, ink, 0.4f), 2.8f * k))
    using (Pen front = new Pen(ink, 2.9f * k))
    using (Brush b = new SolidBrush(far))
    using (Brush pane = new SolidBrush(glass))
    using (Brush d = new SolidBrush(connected ? Color.FromArgb(240, 113, 47) : Colours.Dim)) {
      g.DrawPath(back, laptop);
      g.FillPath(b, stand);
      g.FillPath(pane, phone);
      Region all = g.Clip;
      g.SetClip(phone, CombineMode.Intersect);
      g.DrawPath(through, laptop);
      g.Clip = all;
      all.Dispose();
      letter.AddArc(x + 17.9f * k, y + 12.9f * k, 20 * k, 20 * k, 270, 180);
      letter.AddLine(x + 27.9f * k, y + 32.9f * k, x + 24.2f * k, y + 32.9f * k);
      letter.AddLine(x + 24.2f * k, y + 32.9f * k, x + 24.2f * k, y + 12.9f * k);
      letter.CloseFigure();
      g.FillPath(d, letter);
      g.DrawPath(front, phone);
    }
    g.SmoothingMode = was;
  }

  static GraphicsPath Curved(RectangleF r, float q) {
    GraphicsPath p = new GraphicsPath();
    p.AddArc(r.X, r.Y, 2 * q, 2 * q, 180, 90);
    p.AddArc(r.Right - 2 * q, r.Y, 2 * q, 2 * q, 270, 90);
    p.AddArc(r.Right - 2 * q, r.Bottom - 2 * q, 2 * q, 2 * q, 0, 90);
    p.AddArc(r.X, r.Bottom - 2 * q, 2 * q, 2 * q, 90, 90);
    p.CloseFigure();
    return p;
  }

  protected override void OnPaint(PaintEventArgs e) {
    Graphics g = e.Graphics;
    Palette p = Colours;
    PaintBack(g);
    using (Pen pen = new Pen(p.Line)) g.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);

    Logo(g, Px(Edge), Px(26));
    Write(g, head, bold, 54, Edge, 199, 40, p.Text);

    if (offer != null) {
      Write(g, offer[2], heading, Edge, yOffer, Inner, 24, p.Text);
      Write(g, offer[3], small, Edge, yOffer + 25, Inner, 20, p.Dim);
      for (int i = 4; i < offer.Length; i++) WriteName(g, offer[i], plain, Edge, yOffer + 48 + (i - 4) * 20, Inner, 20, p.Text);
    } else if (xfer != null) {
      Pixels(g);
      WriteName(g, xfer[2], bold, Edge, yXfer + 60, Inner - 89, 20, p.Text);
      Write(g, xfer[3], small, Edge, yXfer + 82, Inner - 89, 18, p.Dim);
    }

    string[] names = { "Processor", "Graphics", "Battery" };
    for (int i = 0; i < 3; i++) {
      Write(g, stats[i], number, Edge + i * 118, yStats, 114, 36, p.Text);
      Write(g, names[i], small, Edge + i * 118, yStats + 36, 114, 18, p.Dim);
    }

    if (copiesOn) {
      Write(g, "Copies", heading, Edge, yCopies, Inner, 24, p.Text);
      if (copies.Count == 0) Write(g, "Nothing copied yet", small, Edge, yCopies + 30, Inner, 40, p.Dim);
      for (int i = 0; i < copies.Count; i++) {
        WriteName(g, copies[i][2], row, Edge, yCopies + 26 + i * 52, Inner - 79, 52, p.Text);
        if (i > 0) using (Pen pen = new Pen(p.Line)) g.DrawLine(pen, Px(Edge), Px(yCopies + 26 + i * 52), Px(Edge + Inner), Px(yCopies + 26 + i * 52));
      }
    }
  }

  // The transfer as pixels: solid up to the real percentage, a crumbling front, loose ones flying ahead.
  // Phone to laptop runs right to left.
  void Pixels(Graphics g) {
    int percent;
    int.TryParse(xfer[4], out percent);
    float front = percent * Columns / 100f;
    Color dark = Palette.Mix(Colours.Back, Colours.Text, 0.07f);
    for (int c = 0; c < Columns; c++)
      for (int r = 0; r < Rows; r++) {
        int x = xfer[5] == "in" ? Columns - 1 - c : c;
        Color colour = dark;
        float ahead = c - front;
        if (ahead < -3) colour = Colours.Accent;
        else if (ahead < 0) colour = Palette.Mix(Colours.Back, Colours.Accent, 0.55f + Noise(c, r) % 46 / 100f);
        else if (percent < 100 && Noise(c - tick, r * 7 + 3) % 100 < 22 - (int)ahead) colour = Palette.Mix(Colours.Back, Colours.Loose, 0.45f + Noise(c - tick, r) % 50 / 100f);
        using (Brush b = new SolidBrush(colour))
          g.FillRectangle(b, Px(Edge + x * 9), Px(yXfer + r * 9), Px(Edge + x * 9 + 7) - Px(Edge + x * 9), Px(yXfer + r * 9 + 7) - Px(yXfer + r * 9));
      }
  }

  static int Noise(int a, int b) {
    unchecked {
      uint n = (uint)(a * 374761393 + b * 668265263);
      n = (n ^ (n >> 13)) * 1274126177u;
      return (int)((n >> 8) & 0x7fff);
    }
  }

  protected override void Dispose(bool disposing) {
    if (disposing) {
      motion.Dispose();
      foreach (Font f in new Font[] { plain, small, bold, heading, number, row }) if (f != null) f.Dispose();
    }
    base.Dispose(disposing);
  }
}
}
