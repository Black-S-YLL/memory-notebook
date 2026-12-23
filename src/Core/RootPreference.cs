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

        /// <summary>Returns the saved root, or null when absent or unreadable.</summary>
        public static string Load(string dataDir)
        {
            if (string.IsNullOrWhiteSpace(dataDir)) return null;
            try
            {
                string path = FilePath(dataDir);
                if (!File.Exists(path)) return null;
                JObject obj = JObject.Parse(File.ReadAllText(path, Encoding.UTF8));
                JToken token = obj["root"];
                if (token == null || token.Type != JTokenType.String) return null;
                string root = ((string)token).Trim();
                return root.Length > 0 ? root : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>Persists a validated root atomically inside the app data directory.</summary>
        public static void Save(string dataDir, string normalizedRoot)
        {
            string target = FilePath(dataDir);
            string temp = target + ".tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                JObject obj = new JObject();
                obj["version"] = 1;
                obj["root"] = normalizedRoot;
                File.WriteAllText(temp, obj.ToString(Newtonsoft.Json.Formatting.Indented), new UTF8Encoding(false));
                if (File.Exists(target))
                    File.Replace(temp, target, null);
                else
                    File.Move(temp, target);
            }
            catch (Exception ex)
            {
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }
                throw new NotebookException("PREF_SAVE_FAILED", "无法记住记忆库位置：" + ex.Message + "。请检查应用数据目录是否可写，或设置环境变量 MEMORY_NOTEBOOK_DATA_DIR。");
            }
        }
    }
}
