// Rabtix.exe: starts the bundled node.exe with no console window, waits, and says why if it stopped with an error.
// Built by scripts/make-windows-zip.sh. C# 5, .NET Framework 4.8 (part of Windows).
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("Rabtix")]
[assembly: AssemblyProduct("Rabtix")]

static class Rabtix {
  [STAThread]
  static int Main(string[] args) {
    string folder = AppDomain.CurrentDomain.BaseDirectory;
    string reasonFile = Path.Combine(folder, "agent\\last-error.txt");
    try { File.Delete(reasonFile); } catch (Exception) { } // only this run's reason is shown
    try {
      StringBuilder line = new StringBuilder("--experimental-strip-types --disable-warning=ExperimentalWarning agent\\src\\main.ts");
      foreach (string a in args) line.Append(' ').Append(Quote(a));
      line.Append(" --quiet");
      ProcessStartInfo start = new ProcessStartInfo(Path.Combine(folder, "node.exe"), line.ToString());
      start.WorkingDirectory = folder;
      start.UseShellExecute = false;
      start.CreateNoWindow = true;
      using (Process node = Process.Start(start)) {
        node.WaitForExit();
        if (node.ExitCode == 0) return 0;
      }
    } catch (Exception) { }
    string reason = "";
    try { reason = File.ReadAllText(reasonFile, Encoding.UTF8).Trim(); } catch (Exception) { }
    if (reason.Length > 600) reason = reason.Substring(0, 600);
    if (reason.Length == 0) reason = "Rabtix stopped unexpectedly. Run Diagnose.bat in the Rabtix folder to see why.";
    MessageBox.Show(reason, "Rabtix", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    return 1;
  }

  // One argument, quoted the way node reads its command line.
  static string Quote(string a) {
    StringBuilder q = new StringBuilder("\"");
    int slashes = 0;
    foreach (char c in a) {
      if (c == '\\') { slashes++; continue; }
      q.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
      slashes = 0;
    }
    return q.Append('\\', slashes * 2).Append('"').ToString();
  }
}
