using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace CodexReset
{
    internal static class Launcher
    {
        private static Mutex instanceMutex;
        private static NotifyIcon trayIcon;
        private static MenuItem statusMenuItem;
        private static Process serviceProcess;
        private static string rootDirectory;
        private static string logPath;
        private static readonly object LogLock = new object();
        private static bool stopping;

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr windowHandle);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr windowHandle, int command);

        [STAThread]
        private static int Main()
        {
            bool ownsMutex;
            instanceMutex = new Mutex(true, "Local\\CodexReset.Launcher", out ownsMutex);
            if (!ownsMutex)
            {
                MessageBox.Show("重置预测已经在后台运行。请在系统托盘中找到仪表盘图标。", "Codex Reset",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                instanceMutex.Dispose();
                return 0;
            }

            rootDirectory = AppDomain.CurrentDomain.BaseDirectory;
            var logDirectory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CodexReset", "logs");
            Directory.CreateDirectory(logDirectory);
            logPath = Path.Combine(logDirectory, "launcher.log");

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            CreateTrayIcon();
            if (!StartService())
            {
                trayIcon.Dispose();
                instanceMutex.Dispose();
                return 1;
            }

            trayIcon.Visible = true;
            trayIcon.ShowBalloonTip(2500, "重置预测", "正在后台运行。右键托盘图标可手动退出。",
                ToolTipIcon.Info);
            Application.Run();
            CleanupTray();
            instanceMutex.Dispose();
            return 0;
        }

        private static void CreateTrayIcon()
        {
            var executableIcon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            statusMenuItem = new MenuItem("● 重置预测正在运行") { Enabled = false };
            var showItem = new MenuItem("显示 Codex", delegate { ActivateCodex(); });
            var restartItem = new MenuItem("重新启动重置预测", delegate { RestartService(); });
            var exitItem = new MenuItem("退出重置预测", delegate { ExitApplication(); });
            trayIcon = new NotifyIcon
            {
                Icon = executableIcon ?? SystemIcons.Application,
                Text = "Codex Reset · 重置预测",
                ContextMenu = new ContextMenu(new[] {
                    statusMenuItem, new MenuItem("-"), showItem, restartItem, new MenuItem("-"), exitItem
                })
            };
            trayIcon.DoubleClick += delegate { ActivateCodex(); };
        }

        private static bool StartService()
        {
            var script = Path.Combine(rootDirectory, "Start-CodexReset.ps1");
            if (!File.Exists(script))
            {
                MessageBox.Show("安装文件不完整：缺少 Start-CodexReset.ps1。", "Codex Reset",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }

            var startInfo = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "WindowsPowerShell\\v1.0\\powershell.exe"),
                Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" +
                    script + "\" -NonInteractiveLauncher",
                WorkingDirectory = rootDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };

            try
            {
                stopping = false;
                serviceProcess = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
                serviceProcess.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args) {
                    if (args.Data != null) AppendLog(args.Data);
                };
                serviceProcess.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args) {
                    if (args.Data != null) AppendLog("ERROR " + args.Data);
                };
                serviceProcess.Exited += delegate {
                    if (!stopping)
                    {
                        statusMenuItem.Text = "○ 重置预测服务已停止";
                        trayIcon.ShowBalloonTip(4000, "重置预测", "后台服务已停止，可右键重新启动。",
                            ToolTipIcon.Warning);
                    }
                };
                if (!serviceProcess.Start()) throw new InvalidOperationException("无法创建启动进程。");
                serviceProcess.BeginOutputReadLine();
                serviceProcess.BeginErrorReadLine();
                statusMenuItem.Text = "● 重置预测正在运行";
                return true;
            }
            catch (Exception exception)
            {
                AppendLog(exception.ToString());
                MessageBox.Show("启动失败，详情已写入：\n" + logPath, "Codex Reset",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        private static void RestartService()
        {
            stopping = true;
            StopServiceTree();
            RemoveCodexIntegration();
            StartService();
        }

        private static void ExitApplication()
        {
            stopping = true;
            trayIcon.Visible = false;
            StopServiceTree();
            RemoveCodexIntegration();
            Application.ExitThread();
        }

        private static void RemoveCodexIntegration()
        {
            var node = Path.Combine(rootDirectory, "runtime", "node.exe");
            var script = Path.Combine(rootDirectory, "src", "cli", "remove-embed.ts");
            if (!File.Exists(node) || !File.Exists(script)) return;
            try
            {
                using (var process = Process.Start(new ProcessStartInfo {
                    FileName = node,
                    Arguments = "\"" + script + "\"",
                    WorkingDirectory = rootDirectory,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                }))
                {
                    if (process != null) process.WaitForExit(3000);
                }
            }
            catch (Exception exception) { AppendLog("Remove integration: " + exception.Message); }
        }

        private static void StopServiceTree()
        {
            if (serviceProcess == null) return;
            var rootProcessId = serviceProcess.Id;
            var children = new Dictionary<int, List<int>>();
            try
            {
                using (var searcher = new ManagementObjectSearcher("SELECT ProcessId, ParentProcessId FROM Win32_Process"))
                using (var results = searcher.Get())
                {
                    foreach (ManagementObject item in results)
                    {
                        var processId = Convert.ToInt32((uint)item["ProcessId"]);
                        var parentId = Convert.ToInt32((uint)item["ParentProcessId"]);
                        if (!children.ContainsKey(parentId)) children[parentId] = new List<int>();
                        children[parentId].Add(processId);
                    }
                }
                var ordered = new List<int>();
                CollectDescendants(rootProcessId, children, ordered);
                ordered.Reverse();
                foreach (var processId in ordered) KillProcess(processId);
                KillProcess(rootProcessId);
            }
            catch (Exception exception) { AppendLog("Stop service: " + exception.Message); }
            finally
            {
                serviceProcess.Dispose();
                serviceProcess = null;
            }
        }

        private static void CollectDescendants(int parentId, Dictionary<int, List<int>> children, List<int> result)
        {
            List<int> directChildren;
            if (!children.TryGetValue(parentId, out directChildren)) return;
            foreach (var childId in directChildren)
            {
                result.Add(childId);
                CollectDescendants(childId, children, result);
            }
        }

        private static void KillProcess(int processId)
        {
            try
            {
                using (var process = Process.GetProcessById(processId))
                {
                    process.Kill();
                    process.WaitForExit(2000);
                }
            }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
        }

        private static void ActivateCodex()
        {
            foreach (var process in Process.GetProcessesByName("ChatGPT"))
            {
                using (process)
                {
                    if (process.MainWindowHandle == IntPtr.Zero) continue;
                    ShowWindowAsync(process.MainWindowHandle, 9);
                    SetForegroundWindow(process.MainWindowHandle);
                    return;
                }
            }

            if (IsCodexMainProcessRunning())
            {
                trayIcon.ShowBalloonTip(2500, "重置预测", "Codex 正在启动，请稍候。", ToolTipIcon.Info);
                return;
            }

            StartCodex();
        }

        private static bool IsCodexMainProcessRunning()
        {
            try
            {
                using (var searcher = new ManagementObjectSearcher(
                    "SELECT CommandLine FROM Win32_Process WHERE Name='ChatGPT.exe'"))
                using (var results = searcher.Get())
                {
                    foreach (ManagementObject item in results)
                    {
                        var commandLine = Convert.ToString(item["CommandLine"]);
                        if (!String.IsNullOrEmpty(commandLine) &&
                            commandLine.IndexOf("--type=", StringComparison.OrdinalIgnoreCase) < 0)
                            return true;
                    }
                }
            }
            catch (Exception exception) { AppendLog("Detect Codex: " + exception.Message); }
            return false;
        }

        private static void StartCodex()
        {
            var script = Path.Combine(rootDirectory, "Start-CodexReset.ps1");
            try
            {
                Process.Start(new ProcessStartInfo {
                    FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
                        "WindowsPowerShell\\v1.0\\powershell.exe"),
                    Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" +
                        script + "\" -ShowCodex",
                    WorkingDirectory = rootDirectory,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
                trayIcon.ShowBalloonTip(2500, "重置预测", "正在打开 Codex。", ToolTipIcon.Info);
            }
            catch (Exception exception)
            {
                AppendLog("Start Codex: " + exception);
                MessageBox.Show("无法打开 Codex，详情已写入：\n" + logPath, "Codex Reset",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void AppendLog(string message)
        {
            lock (LogLock)
            {
                File.AppendAllText(logPath, DateTimeOffset.Now.ToString("O") + " " + message + Environment.NewLine);
            }
        }

        private static void CleanupTray()
        {
            if (trayIcon == null) return;
            trayIcon.Visible = false;
            trayIcon.Dispose();
        }
    }
}
