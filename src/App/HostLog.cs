using System;
using System.IO;
using System.Text;

namespace MemoryNotebook.App
{
    internal static class HostLog
    {
        private static readonly object Gate = new object();
        private static string _file;

        public static void Init(string file)
        {
            _file = file;
            try
            {
                string dir = Path.GetDirectoryName(file);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            }
            catch { }
        }

        public static void Write(string message)
        {
            if (string.IsNullOrEmpty(_file)) return;
            try
            {
                string line = DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + (message ?? "") + Environment.NewLine;
                lock (Gate) { File.AppendAllText(_file, line, new UTF8Encoding(false)); }
            }
            catch { }
        }
    }
}
