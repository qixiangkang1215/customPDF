using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyTitle("卸载纸屿 PDF")]
[assembly: AssemblyProduct("纸屿 PDF")]

internal static class Uninstall
{
    const string Launcher = "纸屿 PDF.exe";
    const string AppInfo = @"resources\app\package.json";
    const string Self = "卸载纸屿 PDF.exe";
    static readonly Assembly Build = Assembly.GetExecutingAssembly();
    static readonly string Root = Path.GetDirectoryName(Build.Location);
    static readonly string Title = Text("卸载", "解除安裝", "Uninstall") + " 纸屿 PDF v" +
        Build.GetName().Version.ToString(3);

    static string Text(string simplified, string traditional, string english)
    {
        var locale = CultureInfo.CurrentUICulture;
        if (locale.TwoLetterISOLanguageName != "zh") return english;
        return new[] { "zh-TW", "zh-HK", "zh-MO", "zh-Hant" }.Contains(locale.Name)
            ? traditional : simplified;
    }

    static string Digest(Stream stream)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static void CheckPath(string file)
    {
        if (!Path.GetFullPath(file).StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        for (string p = file; p != null; p = Path.GetDirectoryName(p))
        {
            if ((File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException();
            if (p == Root) return;
        }
        throw new InvalidDataException();
    }

    static void RemovePackage()
    {
        var manifest = new Dictionary<string, string>();
        using (var reader = new StreamReader(Build.GetManifestResourceStream("files")))
        {
            string line;
            while ((line = reader.ReadLine()) != null)
                manifest.Add(line.Substring(65), line.Substring(0, 64));
        }
        var launcher = Path.Combine(Root, Launcher);
        var identity = Path.Combine(Root, AppInfo);
        CheckPath(launcher);
        CheckPath(identity);
        var files = new List<string>();
        var folders = new HashSet<string>();
        // Hold an exclusive lock so the app cannot start halfway through removal.
        using (var guard = File.Open(launcher, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            if (Digest(guard) != manifest[Launcher]) throw new InvalidDataException();
            using (var info = File.OpenRead(identity))
                if (Digest(info) != manifest[AppInfo]) throw new InvalidDataException();

            // Check the entire list before removing anything. Never enumerate user files for deletion.
            foreach (var item in manifest)
            {
                if (item.Key == Launcher || item.Key == AppInfo) continue;
                string file = Path.Combine(Root, item.Key);
                if (!File.Exists(file)) continue;
                CheckPath(file);
                using (var input = File.OpenRead(file))
                    if (Digest(input) != item.Value) continue;
                files.Add(file);
            }
            files.Add(identity);
            foreach (string file in files)
            {
                CheckPath(file);
                File.Delete(file);
                for (string dir = Path.GetDirectoryName(file); dir != Root; dir = Path.GetDirectoryName(dir))
                    folders.Add(dir);
            }
        }
        File.Delete(launcher);
        foreach (string dir in folders.OrderByDescending(d => d.Length))
        {
            CheckPath(dir);
            if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir, false);
        }
    }

    // Windows locks the running uninstaller. Only remove this exact file once it exits.
    static void Finish()
    {
        const string cleanup = @"
            Wait-Process -Id $env:ZHIYU_UNINSTALL_PID -Timeout 60 -ErrorAction SilentlyContinue
            $file = $env:ZHIYU_UNINSTALL_FILE
            if ([IO.Path]::GetFileName($file) -ne '卸载纸屿 PDF.exe') { exit 1 }
            if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $env:ZHIYU_UNINSTALL_HASH) { exit 1 }
            Remove-Item -LiteralPath $file -ErrorAction Stop
            $folder = [IO.Path]::GetDirectoryName($file)
            if ([IO.Directory]::GetFileSystemEntries($folder).Length -eq 0) {
                [IO.Directory]::Delete($folder, $false)
            }";
        var start = new ProcessStartInfo {
            FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
            WorkingDirectory = Environment.SystemDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            Arguments = "-NoProfile -NonInteractive -Command \"" + cleanup + "\""
        };
        start.EnvironmentVariables["ZHIYU_UNINSTALL_PID"] = Process.GetCurrentProcess().Id.ToString();
        start.EnvironmentVariables["ZHIYU_UNINSTALL_FILE"] = Build.Location;
        using (var input = File.OpenRead(Build.Location))
            start.EnvironmentVariables["ZHIYU_UNINSTALL_HASH"] = Digest(input);
        Process.Start(start).Dispose();
    }

    [STAThread]
    static int Main()
    {
        Application.EnableVisualStyles();
        return Run(prompt => MessageBox.Show(prompt, Title, MessageBoxButtons.YesNo,
            MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes,
            (message, icon) => MessageBox.Show(message, Title, MessageBoxButtons.OK, icon));
    }

    static int Run(Func<string, bool> confirm, Action<string, MessageBoxIcon> notify)
    {
        string question = Text(
            "确定卸载以下目录中的纸屿 PDF 吗？\n\n{0}\n\n仅移除此版本的程序文件。保留个人文档、草稿、账号数据和已修改的配置。",
            "確定解除安裝以下資料夾中的紙嶼 PDF 嗎？\n\n{0}\n\n僅移除此版本的程式檔案。保留個人文件、草稿、帳號資料和已修改的設定。",
            "Uninstall this copy of 纸屿 PDF?\n\n{0}\n\nYour documents, drafts, account data and modified settings will be kept.");
        if (!confirm(String.Format(question, Root))) return 1;
        try
        {
            if (Path.GetFileName(Build.Location) != Self || Root == Path.GetPathRoot(Root))
                throw new InvalidDataException();
            CheckPath(Build.Location);
            Cursor.Current = Cursors.WaitCursor;
            RemovePackage();
            Cursor.Current = Cursors.Default;
            notify(Text("卸载完成。个人文档和草稿已保留。",
                "解除安裝完成。個人文件和草稿已保留。",
                "Uninstalled. Your documents and drafts were kept."), MessageBoxIcon.Information);
            Finish();
            return 0;
        }
        catch (Exception ex)
        {
            Cursor.Current = Cursors.Default;
            string message = ex is InvalidDataException || ex is FileNotFoundException || ex is DirectoryNotFoundException
                ? Text("程序文件或版本不匹配，已停止卸载。请在原版程序目录运行卸载程序。",
                    "程式檔案或版本不相符，已停止解除安裝。請在原版程式資料夾執行。",
                    "Files or version do not match. Run this uninstaller from its original folder.")
                : Text("未能完成卸载。请先退出纸屿 PDF，关闭占用文件的程序，并检查文件夹权限后重试。",
                    "無法完成解除安裝。請先結束紙嶼 PDF，關閉占用檔案的程式，並檢查資料夾權限後重試。",
                    "Could not finish. Close the app and any open files, check folder permissions and retry.");
            notify(message, MessageBoxIcon.Warning);
            return 2;
        }
    }
}
