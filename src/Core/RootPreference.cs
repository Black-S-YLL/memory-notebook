using System;
using System.IO;
using System.Text;
using Newtonsoft.Json.Linq;

namespace MemoryNotebook.Core
{
    /// <summary>
    /// Validates a memory vault folder and remembers the user's chosen location.
    /// Preferences live in the app data directory, never inside the vault.
    /// </summary>
    public static class RootPreference
    {
        public const string FileName = "preferences.json";

        public static string FilePath(string dataDir)
        {
            if (string.IsNullOrWhiteSpace(dataDir))
                throw new ArgumentException("dataDir is required", "dataDir");
            return Path.Combine(Path.GetFullPath(dataDir), FileName);
        }

        /// <summary>
        /// Returns a normalized absolute folder or throws NotebookException with a
        /// user-facing reason. A valid vault needs both memory/ and scripts/mem.py.
        /// </summary>
        public static string Validate(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
                throw new NotebookException("INVALID_VAULT", "没有选择记忆库文件夹。");
            string input = raw.Trim();
            if (input.Length >= 2 && input[0] == '"' && input[input.Length - 1] == '"')
                input = input.Substring(1, input.Length - 2).Trim();
            string full;
            try { full = Path.GetFullPath(input); }
            catch (Exception)
            {
                throw new NotebookException("INVALID_VAULT", "这个路径没法识别，请重新选择记忆库文件夹。");
            }
            string normalized = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (normalized.Length == 0) normalized = full;
            else if (normalized.EndsWith(":", StringComparison.Ordinal))
                normalized += Path.DirectorySeparatorChar;

            if (!Directory.Exists(normalized))
                throw new NotebookException("INVALID_VAULT", "选中的文件夹不存在：" + normalized);
            if (!Directory.Exists(Path.Combine(normalized, "memory")))
                throw new NotebookException("INVALID_VAULT", "这个文件夹不是记忆库：缺少 memory 文件夹。请选择同时包含 memory/ 和 scripts\\mem.py 的目录。");
            if (!File.Exists(Path.Combine(normalized, "scripts", "mem.py")))
                throw new NotebookException("INVALID_VAULT", "这个文件夹不是记忆库：缺少 scripts\\mem.py。请选择同时包含 memory/ 和 scripts\\mem.py 的目录。");
            return normalized;
        }

        private static JObject ReadObject(string dataDir)
        {
            JObject empty = new JObject();
            empty["version"] = 1;
            if (string.IsNullOrWhiteSpace(dataDir)) return empty;
            try
            {
                string path = FilePath(dataDir);
                if (!File.Exists(path)) return empty;
                JObject obj = JObject.Parse(File.ReadAllText(path, Encoding.UTF8));
                if (obj["version"] == null) obj["version"] = 1;
                return obj;
            }
            catch (Exception)
            {
                return empty;
            }
        }

        private static string LoadString(string dataDir, string key)
        {
            JToken token = ReadObject(dataDir)[key];
            if (token == null || token.Type != JTokenType.String) return null;
            string value = ((string)token).Trim();
            return value.Length > 0 ? value : null;
        }

        /// <summary>Returns the saved root, or null when absent or unreadable.</summary>
        public static string Load(string dataDir)
        {
            return LoadString(dataDir, "root");
        }

        /// <summary>Returns the remembered Python interpreter, or null when absent.</summary>
        public static string LoadPython(string dataDir)
        {
            return LoadString(dataDir, "python");
        }

        private static void Write(string dataDir, JObject obj)
        {
            string target = FilePath(dataDir);
            string temp = target + ".tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                File.WriteAllText(temp, obj.ToString(Newtonsoft.Json.Formatting.Indented), new UTF8Encoding(false));
                if (File.Exists(target))
                    File.Replace(temp, target, null);
                else
                    File.Move(temp, target);
            }
            catch (Exception ex)
            {
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }
                throw new NotebookException("PREF_SAVE_FAILED", "无法保存本机偏好：" + ex.Message + "。请检查应用数据目录是否可写，或设置环境变量 MEMORY_NOTEBOOK_DATA_DIR。");
            }
        }

        /// <summary>Persists a validated root atomically, keeping the remembered Python path.</summary>
        public static void Save(string dataDir, string normalizedRoot)
        {
            JObject obj = ReadObject(dataDir);
            obj["version"] = 1;
            obj["root"] = normalizedRoot;
            Write(dataDir, obj);
        }

        /// <summary>Persists a validated Python executable atomically, keeping the chosen vault.</summary>
        public static void SavePython(string dataDir, string normalizedPython)
        {
            JObject obj = ReadObject(dataDir);
            obj["version"] = 1;
            obj["python"] = normalizedPython;
            Write(dataDir, obj);
        }

        /// <summary>Forgets the Python choice while leaving the vault preference intact.</summary>
        public static void ClearPython(string dataDir)
        {
            JObject obj = ReadObject(dataDir);
            if (obj["python"] != null) obj.Remove("python");
            Write(dataDir, obj);
        }
    }
}
