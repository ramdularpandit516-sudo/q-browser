using System;
using System.Diagnostics;
using System.IO;
class QBrowser
{
    static void Main()
    {
        string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "QBrowserSoftware");
        Directory.CreateDirectory(profile);
        string edge = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\Edge\\Application\\msedge.exe");
        if (!File.Exists(edge))
            edge = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\Edge\\Application\\msedge.exe");
        if (!File.Exists(edge))
        {
            Process.Start("https://q-browser.onrender.com");
            return;
        }
        ProcessStartInfo psi = new ProcessStartInfo(edge);
        psi.Arguments = "--app=https://q-browser.onrender.com --start-maximized --user-data-dir=\"" + profile + "\" --no-first-run --disable-features=msEdgeFirstRunExperience";
        Process.Start(psi);
    }
}
