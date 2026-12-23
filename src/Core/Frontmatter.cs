using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace MemoryNotebook.Core
{
    /// <summary>
    /// Minimal, allocation-light reader for the frontmatter dialect written by mem.py:
    /// scalars (quoted or plain), flow lists, block lists, and nested flow values kept as text.
    /// The notebook never rewrites frontmatter itself; mem.py remains the only writer.
    /// </summary>
    internal static class Frontmatter
    {
        private static readonly Regex KeyLine = new Regex(@"^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$", RegexOptions.Compiled);

        public static Dictionary<string, object> Parse(string text, out string body)
        {
            Dictionary<string, object> map = new Dictionary<string, object>(StringComparer.Ordinal);
            body = text ?? "";
            if (text == null) return map;
            if (text.Length > 0 && text[0] == '\uFEFF') text = text.Substring(1);
            text = text.Replace("\r\n", "\n").Replace('\r', '\n');
            string[] lines = text.Split('\n');
            if (lines.Length == 0 || !string.Equals(lines[0].Trim(), "---", StringComparison.Ordinal)) return map;
            int end = -1;
            for (int i = 1; i < lines.Length; i++)
            {
                if (string.Equals(lines[i].Trim(), "---", StringComparison.Ordinal)) { end = i; break; }
            }
            if (end < 0) return map;

            int idx = 1;
            while (idx < end)
            {
                string line = lines[idx];
                Match m = KeyLine.Match(line);
                if (!m.Success) { idx++; continue; }
                string key = m.Groups[1].Value;
                string raw = m.Groups[2].Success ? m.Groups[2].Value.Trim() : "";
                if (raw.Length == 0)
                {
                    // Block list entries (rare in mem.py output, but valid YAML).
                    List<object> block = new List<object>();
                    int j = idx + 1;
                    while (j < end && (lines[j].StartsWith("  - ") || lines[j].StartsWith("- ")))
                    {
                        string item = lines[j].TrimStart();
                        if (item.StartsWith("- ")) item = item.Substring(2);
                        block.Add(UnquoteScalar(item.Trim()));
                        j++;
                    }
                    if (block.Count > 0) { map[key] = block; idx = j; continue; }
                    map[key] = "";
                    idx++;
                    continue;
                }
                if (raw.StartsWith("[") && raw.EndsWith("]"))
                {
                    map[key] = ParseFlowList(raw.Substring(1, raw.Length - 2));
                }
                else
                {
                    map[key] = UnquoteScalar(raw);
                }
                idx++;
            }

            StringBuilder sb = new StringBuilder();
            for (int i = end + 1; i < lines.Length; i++)
            {
                if (i > end + 1) sb.Append('\n');
                sb.Append(lines[i]);
            }
            body = sb.ToString().Trim();
            return map;
        }

        private static string UnquoteScalar(string raw)
        {
            if (raw == null) return "";
            raw = raw.Trim();
            if (raw.Length >= 2 && raw[0] == '\'' && raw[raw.Length - 1] == '\'')
            {
                return raw.Substring(1, raw.Length - 2).Replace("''", "'");
            }
            if (raw.Length >= 2 && raw[0] == '"' && raw[raw.Length - 1] == '"')
            {
                string inner = raw.Substring(1, raw.Length - 2);
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < inner.Length; i++)
                {
                    char c = inner[i];
                    if (c == '\\' && i + 1 < inner.Length)
                    {
                        char n = inner[i + 1];
                        if (n == 'n') { sb.Append('\n'); i++; continue; }
                        if (n == 't') { sb.Append('\t'); i++; continue; }
                        if (n == '"' || n == '\\' || n == '/') { sb.Append(n); i++; continue; }
                    }
                    sb.Append(c);
                }
                return sb.ToString();
            }
            return raw;
        }

        private static List<object> ParseFlowList(string inner)
        {
            List<object> output = new List<object>();
            if (inner == null || inner.Trim().Length == 0) return output;
            StringBuilder cur = new StringBuilder();
            int depth = 0;
            char quote = '\0';
            for (int i = 0; i < inner.Length; i++)
            {
                char c = inner[i];
                if (quote != '\0')
                {
                    cur.Append(c);
                    if (quote == '\'' && c == '\'' && i + 1 < inner.Length && inner[i + 1] == '\'')
                    {
                        cur.Append(inner[i + 1]); i++; continue;
                    }
                    if (quote == '"' && c == '\\' && i + 1 < inner.Length)
                    {
                        cur.Append(inner[i + 1]); i++; continue;
                    }
                    if (c == quote) quote = '\0';
                    continue;
                }
                if (c == '\'' || c == '"') { quote = c; cur.Append(c); continue; }
                if (c == '[' || c == '{') { depth++; cur.Append(c); continue; }
                if (c == ']' || c == '}') { depth = Math.Max(0, depth - 1); cur.Append(c); continue; }
                if (c == ',' && depth == 0)
                {
                    output.Add(ParseFlowItem(cur.ToString()));
                    cur.Length = 0;
                    continue;
                }
                cur.Append(c);
            }
            if (cur.Length > 0) output.Add(ParseFlowItem(cur.ToString()));
            return output;
        }

        private static object ParseFlowItem(string raw)
        {
            raw = raw.Trim();
            if (raw.StartsWith("[") && raw.EndsWith("]"))
                return ParseFlowList(raw.Substring(1, raw.Length - 2));
            if (raw.Length >= 2 && ((raw[0] == '\'' && raw[raw.Length - 1] == '\'') || (raw[0] == '"' && raw[raw.Length - 1] == '"')))
                return UnquoteScalar(raw);
            return raw;
        }

        public static string GetString(Dictionary<string, object> map, string key)
        {
            object v;
            if (!map.TryGetValue(key, out v) || v == null) return "";
            return Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";
        }

        public static List<string> GetStringList(Dictionary<string, object> map, string key)
        {
            List<string> result = new List<string>();
            object v;
            if (!map.TryGetValue(key, out v) || v == null) return result;
            string single = v as string;
            if (single != null)
            {
                if (single.Trim().Length > 0) result.Add(single.Trim());
                return result;
            }
            List<object> list = v as List<object>;
            if (list != null)
            {
                foreach (object item in list)
                {
                    string s = Convert.ToString(item, CultureInfo.InvariantCulture);
                    if (!string.IsNullOrWhiteSpace(s)) result.Add(s.Trim());
                }
            }
            return result;
        }

        public static double? GetDouble(Dictionary<string, object> map, string key)
        {
            object v;
            if (!map.TryGetValue(key, out v) || v == null) return null;
            double d;
            if (double.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out d)) return d;
            return null;
        }
    }
}
