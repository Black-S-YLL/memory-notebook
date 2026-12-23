using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace MemoryNotebook.Core
{
    /// <summary>
    /// Read-only view over the memory vault plus writes that exclusively go through mem.py.
    /// Nothing in this class opens a memory markdown file for writing.
    /// </summary>
    public class MemoryStore
    {
        public const string AppVersion = "1.0.1";
        private readonly string _root;
        private readonly string _memDir;
        private readonly string _inboxDir;
        private readonly string _memPy;
        private readonly string _python;
        private readonly MemCli _cli;

        public MemoryStore(string root, string python)
        {
            if (string.IsNullOrWhiteSpace(root)) root = ResolveRoot();
            _root = Path.GetFullPath(root);
            RootPinnedByEnv = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_ROOT"));
            _memDir = Path.Combine(_root, "memory");
            _inboxDir = Path.Combine(_root, "inbox");
            _memPy = Path.Combine(_root, "scripts", "mem.py");
            _python = string.IsNullOrWhiteSpace(python) ? ResolvePython() : python;
            if (!string.IsNullOrEmpty(_python) && File.Exists(_python) && File.Exists(_memPy))
                _cli = new MemCli(_root, _memPy, _python);
        }

        public string Root { get { return _root; } }
        public string MemPy { get { return _memPy; } }
        public string Python { get { return _python; } }
        public bool RootPinnedByEnv { get; private set; }

        public static string ResolveRoot(string dataDir = null)
        {
            string env = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_ROOT");
            if (!string.IsNullOrWhiteSpace(env)) return env.Trim();
            if (!string.IsNullOrWhiteSpace(dataDir))
            {
                string saved = RootPreference.Load(dataDir);
                if (!string.IsNullOrWhiteSpace(saved)) return saved;
            }
            string docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            if (string.IsNullOrWhiteSpace(docs)) docs = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrWhiteSpace(docs)) docs = ".";
            return Path.Combine(docs, "MemoryVault");
        }

        public static string ResolveAuthor()
        {
            string env = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_AUTHOR");
            if (!string.IsNullOrWhiteSpace(env))
            {
                string author = env.Trim();
                if (author.StartsWith("human:", StringComparison.OrdinalIgnoreCase)) return author;
                return "human:" + author + "（记忆本）";
            }
            string user = Environment.UserName;
            if (string.IsNullOrWhiteSpace(user)) user = "local-user";
            return "human:" + user + "（记忆本）";
        }

        public static string ResolvePython()
        {
            string env = Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_PYTHON");
            if (!string.IsNullOrWhiteSpace(env)) return env.Trim();
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            List<string> candidates = new List<string>();
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in path.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string clean = dir.Trim().Trim('"');
                    if (clean.IndexOf("WindowsApps", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                    candidates.Add(Path.Combine(clean, "python.exe"));
                    candidates.Add(Path.Combine(clean, "python3.exe"));
                    candidates.Add(Path.Combine(clean, "py.exe"));
                }
                catch { }
            }
            if (!string.IsNullOrWhiteSpace(home))
            {
                candidates.Add(Path.Combine(home, @"AppData\Local\Programs\Python\Python313\python.exe"));
                candidates.Add(Path.Combine(home, @"AppData\Local\Programs\Python\Python312\python.exe"));
                candidates.Add(Path.Combine(home, @"AppData\Local\Programs\Python\Python311\python.exe"));
                candidates.Add(Path.Combine(home, @"AppData\Local\Programs\Python\Python310\python.exe"));
            }
            candidates.Add(@"C:\Python313\python.exe");
            candidates.Add(@"C:\Python312\python.exe");
            candidates.Add(@"C:\Python311\python.exe");
            candidates.Add(@"C:\Python310\python.exe");
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return "";
        }

        private static string NowIso()
        {
            return DateTimeOffset.Now.ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture);
        }

        private static string TokenString(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null || token.Type == JTokenType.Undefined) return "";
            if (token.Type == JTokenType.String) return (string)token;
            return token.ToString(Formatting.None);
        }

        private static string PropString(JObject obj, string key)
        {
            if (obj == null) return "";
            JToken token = obj[key];
            return TokenString(token);
        }

        private static List<string> TokenStringList(JToken token)
        {
            List<string> list = new List<string>();
            if (token == null || token.Type == JTokenType.Null) return list;
            if (token.Type == JTokenType.Array)
            {
                foreach (JToken item in (JArray)token)
                {
                    string s = TokenString(item).Trim();
                    if (s.Length > 0) list.Add(s);
                }
            }
            else
            {
                string s = TokenString(token).Trim();
                if (s.Length > 0) list.Add(s);
            }
            return list;
        }

        private static string ZoneOf(string relPath, string type)
        {
            string inner = relPath.StartsWith("memory/", StringComparison.Ordinal) ? relPath.Substring(7) : relPath;
            if (inner == "profile.md" || type == "profile") return "profile";
            if (inner.StartsWith("decisions/", StringComparison.Ordinal)) return "decisions";
            if (inner.StartsWith("lessons/", StringComparison.Ordinal)) return "lessons";
            if (inner.StartsWith("journal/", StringComparison.Ordinal)) return "journal";
            if (inner.StartsWith("projects/", StringComparison.Ordinal)) return "projects";
            if (inner.StartsWith("archive/", StringComparison.Ordinal)) return "archive";
            return "other";
        }

        private DocDto ReadDoc(string fullPath, DateTime today)
        {
            string text = File.ReadAllText(fullPath, Encoding.UTF8);
            string body;
            Dictionary<string, object> meta = Frontmatter.Parse(text, out body);
            string rel = fullPath.Substring(_root.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Replace('\\', '/');
            string type = Frontmatter.GetString(meta, "type");
            string uid = Frontmatter.GetString(meta, "uid");
            if (uid.Length == 0) uid = Path.GetFileNameWithoutExtension(fullPath);
            string title = Frontmatter.GetString(meta, "title");
            if (title.Length == 0)
            {
                foreach (string line in body.Split('\n'))
                {
                    if (line.StartsWith("# ", StringComparison.Ordinal)) { title = line.Substring(2).Trim(); break; }
                }
            }
            if (title.Length == 0) title = uid;
            string reviewAfter = Frontmatter.GetString(meta, "review_after");
            bool stale = false;
            if (string.Equals(Frontmatter.GetString(meta, "status"), "active", StringComparison.OrdinalIgnoreCase) && reviewAfter.Length >= 10)
            {
                DateTime due;
                if (DateTime.TryParseExact(reviewAfter.Substring(0, 10), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out due))
                    stale = due.Date < today.Date;
            }
            DocDto dto = new DocDto();
            dto.Uid = uid;
            dto.Type = type;
            dto.Title = title;
            dto.Status = Frontmatter.GetString(meta, "status");
            if (dto.Status.Length == 0) dto.Status = "active";
            dto.Created = Frontmatter.GetString(meta, "created");
            dto.Updated = Frontmatter.GetString(meta, "updated");
            dto.Confidence = Frontmatter.GetDouble(meta, "confidence");
            dto.Source = Frontmatter.GetStringList(meta, "source");
            dto.Tags = Frontmatter.GetStringList(meta, "tags");
            dto.Sensitivity = Frontmatter.GetString(meta, "sensitivity");
            dto.Topic = Frontmatter.GetString(meta, "topic");
            dto.Project = Frontmatter.GetString(meta, "project");
            dto.ReviewAfter = reviewAfter;
            dto.IsStale = stale;
            dto.Zone = ZoneOf(rel, type);
            dto.Path = rel;
            dto.Body = body;
            dto.Links = Frontmatter.GetStringList(meta, "links");
            dto.Supersedes = Frontmatter.GetStringList(meta, "supersedes");
            dto.SupersededBy = Frontmatter.GetStringList(meta, "superseded_by");
            dto.Related = Frontmatter.GetStringList(meta, "related");
            return dto;
        }

        private List<InboxDto> ReadPendingInbox()
        {
            List<InboxDto> pending = new List<InboxDto>();
            if (!Directory.Exists(_inboxDir)) return pending;
            string[] files = Directory.GetFiles(_inboxDir, "*.jsonl");
            Array.Sort(files, StringComparer.Ordinal);
            foreach (string file in files)
            {
                string[] lines = File.ReadAllLines(file, Encoding.UTF8);
                foreach (string raw in lines)
                {
                    if (string.IsNullOrWhiteSpace(raw)) continue;
                    try
                    {
                        // Keep ISO timestamps as strings: Json.NET would otherwise parse them as Date tokens.
                        JObject row;
                        using (var textReader = new StringReader(raw))
                        using (var jsonReader = new JsonTextReader(textReader))
                        {
                            jsonReader.DateParseHandling = DateParseHandling.None;
                            row = JObject.Load(jsonReader);
                        }
                        if (!string.Equals(PropString(row, "status"), "pending", StringComparison.Ordinal)) continue;
                        InboxDto dto = new InboxDto();
                        dto.Id = PropString(row, "id");
                        dto.Ts = PropString(row, "ts");
                        dto.Type = PropString(row, "type");
                        dto.Title = PropString(row, "title");
                        dto.Text = PropString(row, "text");
                        dto.Status = "pending";
                        dto.Topic = PropString(row, "topic");
                        dto.Project = PropString(row, "project");
                        dto.Source = TokenStringList(row["source"]);
                        dto.Tags = TokenStringList(row["tags"]);
                        JToken conf = row["confidence"];
                        if (conf != null && (conf.Type == JTokenType.Float || conf.Type == JTokenType.Integer))
                            dto.Confidence = (double)conf;
                        pending.Add(dto);
                    }
                    catch (Exception)
                    {
                        // A malformed inbox row is surfaced by health verification; keep the rest readable.
                    }
                }
            }
            pending.Reverse();
            return pending;
        }

        private HealthDto CheckHealth()
        {
            HealthDto h = new HealthDto();
            h.CheckedAt = NowIso();
            if (_cli == null)
            {
                h.Ok = false;
                h.ExitCode = -1;
                h.Summary = File.Exists(_memPy) ? "未找到 Python，无法校验" : "未找到 scripts/mem.py";
                h.Output = h.Summary + "\r\n可设置 MEMORY_NOTEBOOK_PYTHON 指定 Python 路径。";
                return h;
            }
            try
            {
                CliResult r = _cli.Run(new[] { "verify" }, null, 20000);
                h.ExitCode = r.ExitCode;
                h.Ok = r.ExitCode == 0;
                string combined = r.Combined;
                h.Output = combined.Length > 1600 ? combined.Substring(combined.Length - 1600) : combined;
                string summary = "";
                foreach (string line in combined.Split('\n'))
                {
                    string t = line.Trim();
                    if (t.StartsWith("verify:", StringComparison.OrdinalIgnoreCase) || t.StartsWith("verify OK", StringComparison.OrdinalIgnoreCase))
                    {
                        if (t.Length > 0) summary = t;
                    }
                }
                if (summary.Length == 0) summary = h.Ok ? "校验通过" : "校验未通过";
                h.Summary = summary;
            }
            catch (Exception ex)
            {
                h.Ok = false;
                h.ExitCode = -1;
                h.Summary = "校验未运行：" + ex.Message;
                h.Output = ex.Message;
            }
            return h;
        }

        public StateDto GetState()
        {
            if (!Directory.Exists(_memDir)) throw new NotebookException("找不到记忆库目录：" + _memDir + "\r\n请检查记忆库位置，或设置 MEMORY_NOTEBOOK_ROOT。");
            DateTime today = DateTime.Today;
            List<DocDto> docs = new List<DocDto>();
            foreach (string file in Directory.GetFiles(_memDir, "*.md", SearchOption.AllDirectories))
            {
                docs.Add(ReadDoc(file, today));
            }
            docs = docs.OrderByDescending(d => d.Updated.Length > 0 ? d.Updated : d.Created, StringComparer.Ordinal)
                       .ThenByDescending(d => d.Created, StringComparer.Ordinal)
                       .ThenBy(d => d.Title, StringComparer.OrdinalIgnoreCase)
                       .ToList();
            List<InboxDto> pending = ReadPendingInbox();

            StatsDto stats = new StatsDto();
            stats.TotalDocs = docs.Count;
            stats.Pending = pending.Count;
            stats.Stale = docs.Count(d => d.IsStale);
            stats.ByType = new Dictionary<string, int>(StringComparer.Ordinal);
            stats.ByZone = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (DocDto d in docs)
            {
                string type = string.IsNullOrEmpty(d.Type) ? "other" : d.Type;
                int n;
                stats.ByType.TryGetValue(type, out n);
                stats.ByType[type] = n + 1;
                stats.ByZone.TryGetValue(d.Zone, out n);
                stats.ByZone[d.Zone] = n + 1;
            }
            stats.LastUpdated = docs.Count > 0 ? (docs[0].Updated.Length > 0 ? docs[0].Updated : docs[0].Created) : "";

            List<string> projects = new List<string>();
            string projDir = Path.Combine(_memDir, "projects");
            if (Directory.Exists(projDir))
            {
                foreach (string d in Directory.GetDirectories(projDir))
                    projects.Add(Path.GetFileName(d));
                projects.Sort(StringComparer.OrdinalIgnoreCase);
            }

            StateDto state = new StateDto();
            state.Root = _root;
            state.MemPy = _memPy;
            state.GeneratedAt = NowIso();
            state.AppVersion = AppVersion;
            state.RootPinnedByEnv = RootPinnedByEnv;
            state.Docs = docs;
            state.Pending = pending;
            state.Projects = projects;
            state.Stats = stats;
            state.Health = CheckHealth();
            return state;
        }

        private void EnsureCli()
        {
            if (_cli == null)
            {
                if (!File.Exists(_memPy)) throw new NotebookException("找不到官方记忆库脚本：" + _memPy);
                throw new NotebookException("找不到可用的 Python，无法写入记忆库。\r\n请设置环境变量 MEMORY_NOTEBOOK_PYTHON 指向 python.exe 后重启记忆本。");
            }
        }

        private static string CleanSingleLine(string text)
        {
            return (text ?? "").Replace("\r", "").Replace("\n", " ").Trim();
        }

        /// <summary>Validates a notebook draft and appends it to the inbox via mem.py add --stdin-json.</summary>
        public string AddNote(JObject payload)
        {
            EnsureCli();
            if (payload == null) throw new NotebookException("没有收到要保存的笔记。");
            string type = PropString(payload, "type").Trim().ToLowerInvariant();
            if (type != "decision" && type != "lesson" && type != "journal")
                throw new NotebookException("类型只能是 决策（decision）、教训（lesson）或日志（journal）。");

            string title = CleanSingleLine(PropString(payload, "title"));
            if (title.Length == 0) throw new NotebookException("标题不能为空。");
            if (title.Length > 80) throw new NotebookException("标题最多 80 个字，请精简一下。");

            string text = PropString(payload, "text").Replace("\r\n", "\n").Replace('\r', '\n').Trim();
            if (text.Length == 0) throw new NotebookException("正文不能为空。");
            if (text.Length > 20000) throw new NotebookException("正文最多 20000 字，请拆成多条。");

            string topic = CleanSingleLine(PropString(payload, "topic"));
            if ((type == "decision" || type == "lesson") && topic.Length == 0)
                throw new NotebookException("决策和教训需要填写主题（topic），整理时才知道归到哪一类。");
            if (topic.Length > 80) throw new NotebookException("主题最多 80 个字。");
            if (topic.Length > 0)
            {
                foreach (char ch in topic)
                {
                    bool ok = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' || ch == '.';
                    if (!ok) throw new NotebookException("主题标识只能用小写英文字母、数字、点、短横线或下划线（例如 ops.runtime），这样整理后的编号才稳定。");
                }
                if (topic[0] == '.' || topic[0] == '-' || topic[0] == '_' || topic[0] == '\0')
                    throw new NotebookException("主题标识要以英文字母或数字开头，例如 ops.runtime。");
                if (topic.IndexOf("..", StringComparison.Ordinal) >= 0)
                    throw new NotebookException("主题标识里不能有连续的点和路径符号。");
            }

            string project = CleanSingleLine(PropString(payload, "project"));
            if (project.Length > 0)
            {
                if (project.IndexOfAny(new[] { '/', '\\', '.', ':' }) >= 0)
                    throw new NotebookException("项目标识不合法。");
                if (!Directory.Exists(Path.Combine(_memDir, "projects", project)))
                    throw new NotebookException("项目 “" + project + "” 在记忆库里不存在，请从下拉列表选择已有项目。");
            }

            List<string> tags = new List<string>();
            JToken tagsToken = payload["tags"];
            List<string> rawTags = new List<string>();
            if (tagsToken != null)
            {
                if (tagsToken.Type == JTokenType.Array) rawTags = TokenStringList(tagsToken);
                else if (tagsToken.Type == JTokenType.String)
                {
                    string tagText = (string)tagsToken;
                    foreach (string part in tagText.Split(new[] { ',', '，', ' ', '\t', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                        rawTags.Add(part);
                }
            }
            foreach (string raw in rawTags)
            {
                string t = raw.Trim().TrimStart('#').Trim();
                if (t.Length == 0) continue;
                if (t.Length > 30) throw new NotebookException("单个标签最多 30 个字：“" + t + "”");
                bool exists = tags.Any(x => string.Equals(x, t, StringComparison.OrdinalIgnoreCase));
                if (!exists) tags.Add(t);
            }
            if (tags.Count > 8) throw new NotebookException("标签最多 8 个，请合并或删去一些。");

            double confidence = 0.8;
            JToken confToken = payload["confidence"];
            if (confToken != null && confToken.Type != JTokenType.Null)
            {
                double parsed;
                if (!double.TryParse(Convert.ToString(confToken, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out parsed)
                    || double.IsNaN(parsed) || double.IsInfinity(parsed) || parsed <= 0 || parsed > 1)
                    throw new NotebookException("把握程度必须大于 0、且不超过 1（官方脚本会把 0 悄悄改成 0.6，所以记忆本直接拦住）。");
                confidence = parsed;
            }

            JObject item = new JObject();
            item["type"] = type;
            item["title"] = title;
            item["text"] = text;
            item["source"] = ResolveAuthor();
            item["sensitivity"] = "private";
            item["confidence"] = confidence;
            item["tags"] = new JArray(tags.ToArray());
            if (topic.Length > 0) item["topic"] = topic;
            if (project.Length > 0) item["project"] = project;

            CliResult r = _cli.Run(new[] { "add", "--stdin-json" }, item.ToString(Formatting.None), 25000);
            if (r.ExitCode != 0) throw new NotebookException("写入收件箱失败：" + r.Combined);
            string output = (r.StdOut ?? "").Trim();
            return output.Length > 0 ? output : "add: 1 条写入 inbox（status=pending）";
        }

        public string Consolidate(bool dryRun)
        {
            EnsureCli();
            string[] args = dryRun ? new[] { "consolidate", "--dry-run" } : new[] { "consolidate" };
            CliResult r = _cli.Run(args, null, 60000);
            if (r.ExitCode != 0) throw new NotebookException((dryRun ? "预览整理失败：" : "整理入库失败：") + r.Combined);
            string output = ((r.StdOut ?? "") + "\n" + (r.StdErr ?? "")).Trim();
            return output.Length > 0 ? output : (dryRun ? "consolidate --dry-run: 没有待处理项" : "consolidate: 没有待处理项");
        }

    }
}
