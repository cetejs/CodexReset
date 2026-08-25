using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CodexReset
{
    internal static class Installer
    {
        private const string ProductName = "Codex Reset";
        private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CodexReset";
        private const int MoveFileDelayUntilReboot = 0x4;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool MoveFileEx(string existingFileName, string newFileName, int flags);

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                var silent = Array.Exists(args, delegate(string value) {
                    return string.Equals(value, "/silent", StringComparison.OrdinalIgnoreCase);
                });
                if (Array.Exists(args, delegate(string value) {
                    return string.Equals(value, "/uninstall", StringComparison.OrdinalIgnoreCase);
                })) return Uninstall(silent);
                var noLaunch = Array.Exists(args, delegate(string value) {
                    return string.Equals(value, "/nolaunch", StringComparison.OrdinalIgnoreCase);
                });
                return Install(silent, noLaunch);
            }
            catch (Exception exception)
            {
                MessageBox.Show(exception.Message, ProductName + " 安装程序",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static string InstallDirectory()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "CodexReset");
        }

        private static string UninstallDirectory()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CodexReset", "uninstall");
        }

        private static bool IsExpectedInstallDirectory(string path)
        {
            var expected = Path.GetFullPath(InstallDirectory()).TrimEnd(Path.DirectorySeparatorChar);
            var actual = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
            return string.Equals(expected, actual, StringComparison.OrdinalIgnoreCase);
        }

        private static int Install(bool silent, bool noLaunch)
        {
            if (!silent)
            {
                var answer = MessageBox.Show(
                    "将为当前 Windows 用户安装 Codex Reset，并创建“CodexReset”快捷方式。\n\n继续吗？",
                    ProductName + " 安装程序", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes) return 0;
            }

            var installDirectory = InstallDirectory();
            if (!IsExpectedInstallDirectory(installDirectory)) throw new InvalidOperationException("安装目录校验失败。");
            var temporaryDirectory = Path.Combine(Path.GetTempPath(), "CodexReset-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporaryDirectory);
            try
            {
                using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("CodexResetPayload"))
                {
                    if (payload == null) throw new InvalidOperationException("安装包缺少应用数据。");
                    using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                        archive.ExtractToDirectory(temporaryDirectory);
                }

                if (Directory.Exists(installDirectory))
                {
                    StopInstalledProcesses(installDirectory, false);
                    try { Directory.Delete(installDirectory, true); }
                    catch (IOException) { throw new InvalidOperationException("请先关闭正在运行的 Codex Reset，然后重新安装。"); }
                    catch (UnauthorizedAccessException) { throw new InvalidOperationException("无法替换旧版本，请先关闭 Codex Reset。"); }
                }
                Directory.CreateDirectory(Path.GetDirectoryName(installDirectory));
                Directory.Move(temporaryDirectory, installDirectory);
                temporaryDirectory = null;

                var uninstallDirectory = UninstallDirectory();
                Directory.CreateDirectory(uninstallDirectory);
                var setupCopy = Path.Combine(uninstallDirectory, "Uninstall.exe");
                File.Copy(Assembly.GetExecutingAssembly().Location, setupCopy, true);
                CreateShortcuts(installDirectory);
                RegisterUninstaller(installDirectory, setupCopy);
            }
            finally
            {
                if (temporaryDirectory != null && Directory.Exists(temporaryDirectory))
                    Directory.Delete(temporaryDirectory, true);
            }

            if (!silent && !noLaunch)
            {
                var launch = MessageBox.Show("安装完成。是否立即启动 CodexReset？",
                    ProductName + " 安装程序", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (launch == DialogResult.Yes)
                    Process.Start(new ProcessStartInfo(Path.Combine(installDirectory, "CodexReset.exe")) { UseShellExecute = true });
            }
            return 0;
        }

        private static void CreateShortcuts(string installDirectory)
        {
            var target = Path.Combine(installDirectory, "CodexReset.exe");
            var desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            var programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            DeleteShortcut(Path.Combine(desktop, "Codex + 重置预测.lnk"));
            DeleteShortcut(Path.Combine(programs, "Codex + 重置预测.lnk"));
            CreateShortcut(Path.Combine(desktop, "CodexReset.lnk"), target, installDirectory);
            CreateShortcut(Path.Combine(programs, "CodexReset.lnk"), target, installDirectory);
        }

        private static void CreateShortcut(string shortcutPath, string target, string workingDirectory)
        {
            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new InvalidOperationException("无法创建 Windows 快捷方式。");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = target;
            shortcut.WorkingDirectory = workingDirectory;
            shortcut.Description = "同时启动 Codex 和重置预测侧栏";
            shortcut.IconLocation = target + ",0";
            shortcut.Save();
            Marshal.FinalReleaseComObject(shortcut);
            Marshal.FinalReleaseComObject(shell);
        }

        private static void RegisterUninstaller(string installDirectory, string uninstaller)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(UninstallKey))
            {
                if (key == null) throw new InvalidOperationException("无法注册卸载程序。");
                key.SetValue("DisplayName", ProductName);
                key.SetValue("DisplayVersion", "0.1.5");
                key.SetValue("Publisher", "Codex Reset");
                key.SetValue("InstallLocation", installDirectory);
                key.SetValue("UninstallString", "\"" + uninstaller + "\" /uninstall");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        private static int Uninstall(bool silent)
        {
            if (!silent)
            {
                var answer = MessageBox.Show("卸载 Codex Reset？历史记录和设置将保留在本地用户数据目录。",
                    ProductName + " 卸载程序", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (answer != DialogResult.Yes) return 0;
            }

            var installDirectory = InstallDirectory();
            if (!IsExpectedInstallDirectory(installDirectory)) throw new InvalidOperationException("卸载目录校验失败。");
            StopInstalledProcesses(installDirectory, true);
            RemoveCodexIntegration(installDirectory);
            DeleteShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                "Codex + 重置预测.lnk"));
            DeleteShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                "Codex + 重置预测.lnk"));
            DeleteShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                "CodexReset.lnk"));
            DeleteShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                "CodexReset.lnk"));
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);

            if (Directory.Exists(installDirectory))
            {
                foreach (var file in Directory.GetFiles(installDirectory, "*", SearchOption.AllDirectories))
                {
                    try { File.Delete(file); }
                    catch { MoveFileEx(file, null, MoveFileDelayUntilReboot); }
                }
                var directories = Directory.GetDirectories(installDirectory, "*", SearchOption.AllDirectories);
                Array.Sort(directories, delegate(string left, string right) { return right.Length.CompareTo(left.Length); });
                foreach (var directory in directories)
                {
                    try { Directory.Delete(directory, false); }
                    catch { MoveFileEx(directory, null, MoveFileDelayUntilReboot); }
                }
                try { Directory.Delete(installDirectory, false); }
                catch { MoveFileEx(installDirectory, null, MoveFileDelayUntilReboot); }
            }
            var uninstallDirectory = UninstallDirectory();
            var currentExecutable = Assembly.GetExecutingAssembly().Location;
            if (currentExecutable.StartsWith(uninstallDirectory + Path.DirectorySeparatorChar,
                StringComparison.OrdinalIgnoreCase))
            {
                MoveFileEx(currentExecutable, null, MoveFileDelayUntilReboot);
                MoveFileEx(uninstallDirectory, null, MoveFileDelayUntilReboot);
            }
            if (!silent)
                MessageBox.Show("卸载完成。历史记录和设置已保留。", ProductName + " 卸载程序",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        private static void DeleteShortcut(string path)
        {
            if (File.Exists(path)) File.Delete(path);
        }

        private static void RemoveCodexIntegration(string installDirectory)
        {
            var node = Path.Combine(installDirectory, "runtime", "node.exe");
            var script = Path.Combine(installDirectory, "src", "cli", "remove-embed.ts");
            if (!File.Exists(node) || !File.Exists(script)) return;
            try
            {
                using (var process = Process.Start(new ProcessStartInfo {
                    FileName = node,
                    Arguments = "\"" + script + "\"",
                    WorkingDirectory = installDirectory,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                }))
                {
                    if (process != null) process.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static void StopInstalledProcesses(string installDirectory, bool includeBrowserSession)
        {
            var normalizedInstall = Path.GetFullPath(installDirectory).TrimEnd(Path.DirectorySeparatorChar) +
                Path.DirectorySeparatorChar;
            var browserProfile = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CodexReset", "browser-profile");
            var currentProcessId = Process.GetCurrentProcess().Id;
            var processIds = new System.Collections.Generic.List<int>();

            using (var searcher = new ManagementObjectSearcher(
                "SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process"))
            using (var results = searcher.Get())
            {
                foreach (ManagementObject item in results)
                {
                    var processId = Convert.ToInt32((uint)item["ProcessId"]);
                    if (processId == currentProcessId) continue;
                    var executablePath = item["ExecutablePath"] as string ?? string.Empty;
                    var commandLine = item["CommandLine"] as string ?? string.Empty;
                    var belongsToInstall = executablePath.StartsWith(normalizedInstall,
                        StringComparison.OrdinalIgnoreCase) || commandLine.IndexOf(normalizedInstall,
                        StringComparison.OrdinalIgnoreCase) >= 0;
                    var isDedicatedBrowser = includeBrowserSession &&
                        string.Equals(item["Name"] as string, "chrome.exe", StringComparison.OrdinalIgnoreCase) &&
                        commandLine.IndexOf("--user-data-dir=" + browserProfile,
                            StringComparison.OrdinalIgnoreCase) >= 0;
                    if (belongsToInstall || isDedicatedBrowser) processIds.Add(processId);
                }
            }

            foreach (var processId in processIds)
            {
                try
                {
                    using (var process = Process.GetProcessById(processId))
                    {
                        if (process.CloseMainWindow() && process.WaitForExit(1500)) continue;
                        process.Kill();
                        process.WaitForExit(3000);
                    }
                }
                catch (ArgumentException) { }
                catch (InvalidOperationException) { }
            }
        }
    }
}
