using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using MemoryNotebook.Core;

namespace MemoryNotebook.App
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Run(args, null);
        }

        internal static void Run(string[] args, string wwwRootOverride)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            HostConfig config = HostConfig.Load(wwwRootOverride);
            HostLog.Init(config.LogFile);
            HostLog.Write("start version=" + MemoryStore.AppVersion + " hidden=" + (config.HideWindow ? "1" : "0"));
            string key = (config.DataDir ?? "").TrimEnd('\\', '/').ToUpperInvariant();
            string hash;
            using (SHA256 sha = SHA256.Create())
            {
                byte[] digest = sha.ComputeHash(Encoding.UTF8.GetBytes(key));
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < 8; i++) sb.Append(digest[i].ToString("x2"));
                hash = sb.ToString();
            }
            bool created = false;
            using (Mutex mutex = new Mutex(true, "Local\\MemoryNotebook.Slim." + hash, out created))
            {
                if (!created)
                {
                    HostLog.Write("already-running");
                    if (!config.HideWindow)
                        MessageBox.Show("记忆本已经开着了，请切到已打开的窗口。", "记忆本", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                try
                {
                    Application.Run(new HostForm(config));
                }
                catch (Exception ex)
                {
                    HostLog.Write("fatal type=" + ex.GetType().Name);
                    if (!config.HideWindow)
                        MessageBox.Show("记忆本启动失败：" + ex.Message, "记忆本", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                finally
                {
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }
        }
    }
}
