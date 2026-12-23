using System;
using System.IO;
using MemoryNotebook.Core;

namespace MemoryNotebook.App
{
    internal class HostConfig
    {
        public string Root;
        public string Python;
        public string PythonSource;
        public string DataDir;
        public string WebViewDir;
        public string LogFile;
        public string WwwRoot;
        public int DebugPort;
        public bool HideWindow;
        public bool DevTools;

        public static string ResolveDataDir()
        {
            string data = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_DATA_DIR");
            if (!string.IsNullOrWhiteSpace(data)) return Path.GetFullPath(data.Trim());

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            if (string.IsNullOrWhiteSpace(baseDir))
                baseDir = Path.GetDirectoryName(typeof(HostConfig).Assembly.Location);
            string fullBase = Path.GetFullPath(baseDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string leaf = Path.GetFileName(fullBase);
            if (string.Equals(leaf, "app", StringComparison.OrdinalIgnoreCase))
            {
                string parent = Path.GetDirectoryName(fullBase);
                if (!string.IsNullOrWhiteSpace(parent)) return Path.Combine(parent, "data");
            }
            return Path.Combine(fullBase, "MemoryNotebook.data");
        }

        public static HostConfig Load(string wwwRootOverride = null)
        {
            HostConfig c = new HostConfig();
            c.DataDir = ResolveDataDir();
            c.Root = MemoryStore.ResolveRoot(c.DataDir);
            PythonPick pick = PythonLocator.Resolve(c.DataDir);
            c.Python = pick.Path ?? "";
            c.PythonSource = string.IsNullOrEmpty(c.Python) ? "none" : (pick.Source ?? "unknown");
            if (!string.IsNullOrEmpty(c.Python) && c.PythonSource != "env" && c.PythonSource != "remembered")
            {
                try
                {
                    RootPreference.SavePython(c.DataDir, c.Python);
                    c.PythonSource = "remembered";
                }
                catch (Exception)
                {
                    // Discovery still works for this session when the data directory is not writable.
                }
            }
            string wv = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_WEBVIEW_DIR");
            c.WebViewDir = string.IsNullOrWhiteSpace(wv) ? Path.Combine(c.DataDir, "WebView2") : Path.GetFullPath(wv);
            string log = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_LOG_FILE");
            c.LogFile = string.IsNullOrWhiteSpace(log) ? Path.Combine(c.DataDir, "logs", "host.log") : Path.GetFullPath(log);
            c.WwwRoot = string.IsNullOrWhiteSpace(wwwRootOverride)
                ? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot")
                : Path.GetFullPath(wwwRootOverride);
            int port;
            if (int.TryParse(Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_DEBUG_PORT"), out port) && port > 0 && port < 65536) c.DebugPort = port;
            c.HideWindow = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_HIDE_WINDOW") == "1";
            c.DevTools = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_DEVTOOLS") == "1";
            return c;
        }
    }
}
