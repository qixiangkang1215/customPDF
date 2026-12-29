using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

// Run the packaged code with test answers instead of interacting with the user's desktop.
class UninstallTest
{
    static void Main(string[] args)
    {
        var stage = new FileInfo(Assembly.GetExecutingAssembly().Location).Directory;
        var root = new DirectoryInfo(args[0]);
        if (stage.Parent.FullName != Path.GetFullPath("tmp") || !stage.Name.StartsWith("portable-test-")
            || root.Parent.FullName != stage.FullName || (root.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new Exception("Expected a temporary test installation");
        var exe = Path.Combine(root.FullName, "卸载纸屿 PDF.exe");
        var build = Assembly.LoadFrom(exe);
        if (build.GetName().Version.ToString(3) != args[1]) throw new Exception("Wrong uninstall version");
        var run = build.GetType("Uninstall").GetMethod("Run", BindingFlags.Static | BindingFlags.NonPublic);
        var launcher = Path.Combine(root.FullName, "纸屿 PDF.exe");
        var app = Path.Combine(root.FullName, @"resources\app");
        var info = Path.Combine(app, "package.json");
        var config = Path.Combine(root.FullName, "api.json");
        var pdf = Path.Combine(app, "my-document.pdf");
        File.WriteAllText(pdf, "personal-document");
        File.WriteAllText(config, "custom-config");
        Action<int> check = expected => {
            bool prompted = false;
            Func<string, bool> confirm = message => {
                prompted = message.Contains(root.FullName);
                return expected != 1;
            };
            MessageBoxIcon status = MessageBoxIcon.None;
            Action<string, MessageBoxIcon> notify = (text, icon) => status = icon;
            int result = (int)run.Invoke(null, new object[] { confirm, notify });
            if (!prompted || result != expected || status != (expected == 0 ? MessageBoxIcon.Information :
                expected == 1 ? MessageBoxIcon.None : MessageBoxIcon.Warning))
                throw new Exception("Unexpected uninstall result " + result + ", expected " + expected);
        };
        check(1);
        using (var locked = File.OpenRead(launcher)) check(2);
        var original = File.ReadAllBytes(info);
        File.WriteAllText(info, "different-version");
        check(2);
        File.WriteAllBytes(info, original);
        if (!File.Exists(Path.Combine(app, @"electron\main.cjs"))) throw new Exception("Premature deletion");
        check(0);
        if (File.ReadAllText(pdf) != "personal-document" || File.ReadAllText(config) != "custom-config")
            throw new Exception("Personal files changed");
    }
}
