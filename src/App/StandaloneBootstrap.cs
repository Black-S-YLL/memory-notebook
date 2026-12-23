using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace MemoryNotebook.App
{
    /// <summary>
    /// Entry point for the single-file build. Managed dependencies, the native
    /// WebView2 loader and the static UI are embedded in this executable. On first
    /// run the runtime files are unpacked into the app's local data directory.
    /// </summary>
    internal static class StandaloneBootstrap
    {
        private const string ResourcePrefix = "MemoryNotebook.Embedded.";
        private static readonly object ResolveLock = new object();
        private static readonly Dictionary<string, Assembly> Resolved = new Dictionary<string, Assembly>(StringComparer.OrdinalIgnoreCase);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetDllDirectory(string lpPathName);

        [STAThread]
        private static void Main(string[] args)
        {
            AppDomain.CurrentDomain.AssemblyResolve += ResolveManagedAssembly;
            try
            {
                string runtimeDir = ExtractRuntime();
                if (!SetDllDirectory(runtimeDir))
                    throw new InvalidOperationException("无法启用内置的 WebView2 加载器（Win32 错误 " + Marshal.GetLastWin32Error() + "）。");
                RunHost(args, Path.Combine(runtimeDir, "wwwroot"));
            }
            catch (Exception ex)
            {
                if (Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_HIDE_WINDOW") != "1")
                    MessageBox.Show("记忆本启动失败：" + ex.Message, "记忆本", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RunHost(string[] args, string wwwRoot)
        {
            Program.Run(args, wwwRoot);
        }

        private static Assembly ResolveManagedAssembly(object sender, ResolveEventArgs args)
        {
            string simpleName = new AssemblyName(args.Name).Name;
            if (!string.Equals(simpleName, "Newtonsoft.Json", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(simpleName, "Microsoft.Web.WebView2.Core", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(simpleName, "Microsoft.Web.WebView2.WinForms", StringComparison.OrdinalIgnoreCase))
                return null;
            lock (ResolveLock)
            {
                Assembly loaded;
                if (Resolved.TryGetValue(simpleName, out loaded)) return loaded;
                byte[] bytes = ReadResource(ResourcePrefix + simpleName + ".dll");
                loaded = Assembly.Load(bytes);
                Resolved[simpleName] = loaded;
                return loaded;
            }
        }

        private static string ExtractRuntime()
        {
            List<KeyValuePair<string, byte[]>> files = new List<KeyValuePair<string, byte[]>>();
            files.Add(new KeyValuePair<string, byte[]>("WebView2Loader.dll", ReadResource(ResourcePrefix + "WebView2Loader.dll")));
            files.Add(new KeyValuePair<string, byte[]>("wwwroot/index.html", ReadResource(ResourcePrefix + "wwwroot.index.html")));
            files.Add(new KeyValuePair<string, byte[]>("wwwroot/app.js", ReadResource(ResourcePrefix + "wwwroot.app.js")));
            files.Add(new KeyValuePair<string, byte[]>("wwwroot/styles.css", ReadResource(ResourcePrefix + "wwwroot.styles.css")));
            files.Add(new KeyValuePair<string, byte[]>("wwwroot/app.ico", ReadResource("MemoryNotebook.App.Icon.ico")));

            string tag;
            using (MemoryStream combined = new MemoryStream())
            {
                foreach (KeyValuePair<string, byte[]> file in files)
                {
                    byte[] length = BitConverter.GetBytes(file.Value.Length);
                    combined.Write(length, 0, length.Length);
                    combined.Write(file.Value, 0, file.Value.Length);
                }
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] digest = sha.ComputeHash(combined.ToArray());
                    StringBuilder sb = new StringBuilder();
                    for (int i = 0; i < 8; i++) sb.Append(digest[i].ToString("x2"));
                    tag = sb.ToString();
                }
            }
            string runtimeDir = Path.Combine(HostConfig.ResolveDataDir(), "runtime", tag);
            foreach (KeyValuePair<string, byte[]> file in files)
            {
                string dest = Path.Combine(runtimeDir, file.Key.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                FileInfo existing = new FileInfo(dest);
                if (existing.Exists && existing.Length == file.Value.Length) continue;
                File.WriteAllBytes(dest, file.Value);
            }
            return runtimeDir;
        }

        private static byte[] ReadResource(string name)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null) throw new InvalidOperationException("单文件缺少内嵌资源：" + name);
                byte[] bytes = new byte[stream.Length];
                int offset = 0;
                while (offset < bytes.Length)
                {
                    int read = stream.Read(bytes, offset, bytes.Length - offset);
                    if (read <= 0) throw new EndOfStreamException("内嵌资源不完整：" + name);
                    offset += read;
                }
                return bytes;
            }
        }
    }
}
