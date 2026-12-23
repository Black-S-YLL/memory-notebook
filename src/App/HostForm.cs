using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using MemoryNotebook.Core;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json.Serialization;

namespace MemoryNotebook.App
{
    internal class HostForm : Form
    {
        private const string VirtualHost = "memorynotebook.local";
        private const string StartUrl = "https://memorynotebook.local/index.html";
        private const int MaxMessageChars = 200000;

        private readonly HostConfig _config;
        private MemoryStore _store;
        private readonly WebView2 _webView;
        private readonly JsonSerializerSettings _json;
        private readonly SemaphoreSlim _gate = new SemaphoreSlim(1, 1);
        private bool _ready;
        private bool _fatalShown;
        private bool _closing;

        public HostForm(HostConfig config)
        {
            _config = config;
            _store = new MemoryStore(config.Root, config.Python, config.DataDir, config.PythonSource);
            _json = new JsonSerializerSettings();
            _json.ContractResolver = new CamelCasePropertyNamesContractResolver();

            Text = "记忆本 · " + VaultTitle(config.Root);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(1440, 900);
            MinimumSize = new Size(1080, 680);
            BackColor = Color.FromArgb(245, 240, 230);
            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("MemoryNotebook.App.Icon.ico"))
                {
                    if (s != null) Icon = new Icon(s);
                }
            }
            catch { }

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.AllowExternalDrop = false;
            _webView.DefaultBackgroundColor = Color.FromArgb(245, 240, 230);
            Controls.Add(_webView);

            if (config.HideWindow)
            {
                ShowInTaskbar = false;
                Location = new Point(-32000, -32000);
            }
            else
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                Location = new Point(area.Left + Math.Max(0, (area.Width - Width) / 2), area.Top + Math.Max(0, (area.Height - Height) / 2));
            }
            FormClosing += delegate { _closing = true; };
            FormClosed += delegate { HostLog.Write("closed"); };
        }

        protected override bool ShowWithoutActivation
        {
            get { return _config.HideWindow; }
        }

        private static string VaultTitle(string root)
        {
            string trimmed = (root ?? "").TrimEnd('\\', '/');
            string name = Path.GetFileName(trimmed);
            return string.IsNullOrEmpty(name) ? root : name;
        }

        private string ShowFolderPicker(string currentRoot)
        {
            if (InvokeRequired)
                return (string)Invoke(new Func<string>(() => ShowFolderPicker(currentRoot)));
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "选择记忆库文件夹（需包含 memory 文件夹和 scripts\\mem.py）";
                dialog.ShowNewFolderButton = false;
                if (!string.IsNullOrWhiteSpace(currentRoot) && Directory.Exists(currentRoot))
                    dialog.SelectedPath = currentRoot;
                return dialog.ShowDialog(this) == DialogResult.OK ? dialog.SelectedPath : null;
            }
        }

        private string ShowPythonPicker(string currentPython)
        {
            if (InvokeRequired)
                return (string)Invoke(new Func<string>(() => ShowPythonPicker(currentPython)));
            using (OpenFileDialog dialog = new OpenFileDialog())
            {
                dialog.Title = "选择 Python 3 解释器";
                dialog.Filter = "Python 解释器 (python.exe;python3.exe;py.exe)|python.exe;python3.exe;py.exe|可执行文件 (*.exe)|*.exe";
                dialog.CheckFileExists = true;
                dialog.Multiselect = false;
                dialog.RestoreDirectory = true;
                try
                {
                    if (!string.IsNullOrWhiteSpace(currentPython) && File.Exists(currentPython))
                    {
                        dialog.InitialDirectory = Path.GetDirectoryName(currentPython);
                        dialog.FileName = Path.GetFileName(currentPython);
                    }
                }
                catch { }
                return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
            }
        }

        /// <summary>Rejects arbitrary executables and returns a short Python 3 version string.</summary>
        private static string ValidatePythonInterpreter(string rawPath)
        {
            string path;
            try { path = Path.GetFullPath((rawPath ?? "").Trim().Trim('"')); }
            catch (Exception) { throw new NotebookException("INVALID_PYTHON", "这个路径没法识别，请重新选择 python.exe。"); }
            if (!File.Exists(path))
                throw new NotebookException("INVALID_PYTHON", "选中的 Python 文件不存在：" + path);
            string name = Path.GetFileName(path).ToLowerInvariant();
            if (name != "python.exe" && name != "python3.exe" && name != "py.exe")
                throw new NotebookException("INVALID_PYTHON", "请选择 python.exe、python3.exe 或 py.exe，而不是其他程序。");
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = path;
            psi.Arguments = "--version";
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            try
            {
                using (Process p = Process.Start(psi))
                {
                    if (p == null) throw new NotebookException("INVALID_PYTHON", "无法启动这个 Python，请重新选择。");
                    Task<string> stdout = p.StandardOutput.ReadToEndAsync();
                    Task<string> stderr = p.StandardError.ReadToEndAsync();
                    if (!p.WaitForExit(5000))
                    {
                        try { p.Kill(); } catch { }
                        throw new NotebookException("INVALID_PYTHON", "检查 Python 超时了，请确认它是可用的 Python 3。");
                    }
                    string combined = ((stdout.Result ?? "") + "\n" + (stderr.Result ?? "")).Trim();
                    if (p.ExitCode != 0 || !Regex.IsMatch(combined, @"Python\s+3\."))
                        throw new NotebookException("INVALID_PYTHON", "这个程序不是可用的 Python 3，请重新选择 python.exe。");
                    Match match = Regex.Match(combined, @"Python\s+3\.[0-9][^\r\n]*");
                    string version = match.Success ? match.Value.Trim() : "Python 3";
                    if (version.Length > 80) version = version.Substring(0, 80);
                    return version;
                }
            }
            catch (NotebookException) { throw; }
            catch (Exception)
            {
                throw new NotebookException("INVALID_PYTHON", "无法运行这个 Python，请重新选择可用的 python.exe。");
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (_config.HideWindow)
            {
                ShowInTaskbar = false;
                Location = new Point(-32000, -32000);
            }
            InitializeWebView();
        }

        private async void InitializeWebView()
        {
            if (_ready) return;
            try
            {
                if (!Directory.Exists(_config.WwwRoot))
                    throw new DirectoryNotFoundException("缺少界面资源：" + _config.WwwRoot);
                string runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
                HostLog.Write("runtime version=" + runtimeVersion);
                Directory.CreateDirectory(_config.WebViewDir);
                string browserArgs = null;
                if (_config.DebugPort > 0)
                {
                    browserArgs = "--remote-debugging-port=" + _config.DebugPort + " --remote-allow-origins=*";
                    if (_config.HideWindow)
                        browserArgs += " --disable-gpu --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";
                }
                CoreWebView2EnvironmentOptions options = browserArgs == null ? null : new CoreWebView2EnvironmentOptions(browserArgs);
                HostLog.Write("creating-env");
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, _config.WebViewDir, options);
                if (_closing || IsDisposed) return;
                HostLog.Write("env-created");
                await _webView.EnsureCoreWebView2Async(environment);
                if (_closing || IsDisposed) return;
                if (_webView.CoreWebView2 == null) throw new InvalidOperationException("WebView2 未初始化");
                Configure(_webView.CoreWebView2);
                _ready = true;
                _webView.CoreWebView2.Navigate(StartUrl);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                Fail("没找到 WebView2 运行时。请安装 Microsoft Edge WebView2 Runtime（Win11 通常已自带）。");
            }
            catch (Exception ex)
            {
                if (_closing || IsDisposed) return;
                HostLog.Write("init-failed type=" + ex.GetType().Name + " message=" + (ex.Message ?? "").Replace("\r", " ").Replace("\n", " "));
                string code = "HOST_INIT";
                string msg = ex.Message ?? "";
                if (msg.IndexOf("user data folder", StringComparison.OrdinalIgnoreCase) >= 0 || msg.IndexOf("WebView2", StringComparison.OrdinalIgnoreCase) >= 0)
                    code = "WEBVIEW2_UNAVAILABLE";
                Fail("记忆本窗口启动失败（" + code + "）：" + msg);
            }
        }

        private void Configure(CoreWebView2 core)
        {
            CoreWebView2Settings s = core.Settings;
            s.IsScriptEnabled = true;
            s.IsWebMessageEnabled = true;
            s.AreHostObjectsAllowed = false;
            s.AreDefaultScriptDialogsEnabled = false;
            s.IsStatusBarEnabled = false;
            s.IsZoomControlEnabled = false;
            s.IsSwipeNavigationEnabled = false;
            s.IsPinchZoomEnabled = false;
            s.IsBuiltInErrorPageEnabled = false;
            s.IsPasswordAutosaveEnabled = false;
            s.IsGeneralAutofillEnabled = false;
            s.IsReputationCheckingRequired = false;
            s.AreBrowserAcceleratorKeysEnabled = _config.DevTools;
            s.AreDevToolsEnabled = _config.DevTools;
            s.AreDefaultContextMenusEnabled = _config.DevTools;

            core.SetVirtualHostNameToFolderMapping(VirtualHost, _config.WwwRoot, CoreWebView2HostResourceAccessKind.DenyCors);
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;
            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.DownloadStarting += OnDownloadStarting;
            core.WebMessageReceived += OnWebMessageReceived;
            HostLog.Write("core-ready root-set=" + (Directory.Exists(_config.Root) ? "1" : "0") + " devtools=" + (_config.DevTools ? "1" : "0"));
        }

        private bool IsLocal(Uri uri)
        {
            return uri != null && uri.Scheme == Uri.UriSchemeHttps && string.Equals(uri.Host, VirtualHost, StringComparison.OrdinalIgnoreCase) && uri.IsDefaultPort;
        }

        private bool IsTrustedSource(string source)
        {
            try
            {
                Uri uri;
                return Uri.TryCreate(source, UriKind.Absolute, out uri) && IsLocal(uri);
            }
            catch { return false; }
        }

        private void OnWebResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            Uri uri;
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out uri) || !IsLocal(uri))
            {
                try
                {
                    e.Response = _webView.CoreWebView2.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Type: text/plain");
                }
                catch { }
            }
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            Uri uri;
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out uri) || !IsLocal(uri))
            {
                e.Cancel = true;
                OpenExternal(e.Uri);
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State = CoreWebView2PermissionState.Deny;
        }

        private void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            e.Cancel = true;
        }

        private void OpenExternal(string raw)
        {
            try
            {
                Uri uri;
                if (!Uri.TryCreate(raw, UriKind.Absolute, out uri)) return;
                if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return;
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo { FileName = uri.AbsoluteUri, UseShellExecute = true });
            }
            catch (Exception ex) { HostLog.Write("open-external-failed type=" + ex.GetType().Name); }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string source = null;
            try { source = e.Source; } catch { }
            if (!_ready || !IsTrustedSource(source))
            {
                HostLog.Write("bridge-reject-source");
                return;
            }
            string text;
            try { text = e.TryGetWebMessageAsString(); }
            catch
            {
                HostLog.Write("bridge-reject-type");
                return;
            }
            if (string.IsNullOrEmpty(text) || text.Length > MaxMessageChars)
            {
                HostLog.Write("bridge-reject-size");
                return;
            }
            JObject msg;
            try { msg = JObject.Parse(text); }
            catch
            {
                HostLog.Write("bridge-reject-json");
                return;
            }
            JToken version = msg["v"];
            long v = 0;
            if (version == null || version.Type != JTokenType.Integer || !long.TryParse(version.ToString(), out v) || v != 1)
            {
                HostLog.Write("bridge-reject-version");
                return;
            }
            string id = msg["id"] != null && msg["id"].Type == JTokenType.String ? (string)msg["id"] : null;
            string method = msg["method"] != null && msg["method"].Type == JTokenType.String ? (string)msg["method"] : null;
            if (string.IsNullOrEmpty(id) || id.Length > 80 || string.IsNullOrEmpty(method) || method.Length > 80)
            {
                HostLog.Write("bridge-reject-frame");
                return;
            }
            JObject payload = msg["payload"] as JObject;
            if (payload == null) payload = new JObject();
            HandleRequest(id, method, payload);
        }

        private async void HandleRequest(string id, string method, JObject payload)
        {
            bool acquired = false;
            try
            {
                acquired = await _gate.WaitAsync(90000);
                if (!acquired)
                {
                    SendError(id, "BUSY", "上一个操作还没结束，请稍等再试。");
                    return;
                }
                switch (method)
                {
                    case "state:get":
                        {
                            StateDto state = await Task.Run(() => _store.GetState());
                            SendOk(id, state);
                            break;
                        }
                    case "root:choose":
                        {
                            if (_config.HideWindow)
                                throw new NotebookException("HOST_UNAVAILABLE", "当前窗口不可用，暂时不能选择记忆库文件夹。");
                            string selected = ShowFolderPicker(_store.Root);
                            if (_closing || IsDisposed) return;
                            if (string.IsNullOrEmpty(selected))
                            {
                                SendOk(id, new { cancelled = true });
                                break;
                            }
                            string newRoot = RootPreference.Validate(selected);
                            MemoryStore candidate = new MemoryStore(newRoot, _config.Python, _config.DataDir, _config.PythonSource);
                            StateDto newState = await Task.Run(() => candidate.GetState());
                            if (_closing || IsDisposed) return;
                            RootPreference.Save(_config.DataDir, newRoot);
                            _store = candidate;
                            _config.Root = newRoot;
                            Text = "记忆本 · " + VaultTitle(newRoot);
                            HostLog.Write("root-switched");
                            SendOk(id, new { cancelled = false, root = newRoot, state = newState });
                            break;
                        }
                    case "python:choose":
                        {
                            if (_config.HideWindow)
                                throw new NotebookException("HOST_UNAVAILABLE", "当前窗口不可用，暂时不能选择 Python 解释器。");
                            string selected = ShowPythonPicker(_store.Python);
                            if (_closing || IsDisposed) return;
                            if (string.IsNullOrEmpty(selected))
                            {
                                SendOk(id, new { cancelled = true });
                                break;
                            }
                            string full = Path.GetFullPath(selected.Trim());
                            string version = await Task.Run(() => ValidatePythonInterpreter(full));
                            if (_closing || IsDisposed) return;
                            bool envPinned = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MEMORY_NOTEBOOK_PYTHON"));
                            MemoryStore pythonCandidate = new MemoryStore(_store.Root, full, _config.DataDir, envPinned ? "env" : "remembered");
                            StateDto pythonState = await Task.Run(() => pythonCandidate.GetState());
                            if (_closing || IsDisposed) return;
                            if (!envPinned) RootPreference.SavePython(_config.DataDir, full);
                            _store = pythonCandidate;
                            _config.Python = full;
                            _config.PythonSource = pythonCandidate.PythonSource;
                            HostLog.Write("python-switched source=" + pythonCandidate.PythonSource);
                            SendOk(id, new { cancelled = false, python = full, pythonVersion = version, envPinned = envPinned, state = pythonState });
                            break;
                        }
                    case "python:auto":
                        {
                            if (_config.HideWindow)
                                throw new NotebookException("HOST_UNAVAILABLE", "当前窗口不可用，暂时不能自动查找 Python 解释器。");
                            PythonPick pick = PythonLocator.Auto(_config.DataDir);
                            if (string.IsNullOrWhiteSpace(pick.Path))
                                throw new NotebookException("PYTHON_NOT_FOUND", "没有自动找到可用的 Python 3。请点“选择 python.exe”手动指定。");
                            string full = Path.GetFullPath(pick.Path.Trim());
                            string version = await Task.Run(() => ValidatePythonInterpreter(full));
                            if (_closing || IsDisposed) return;
                            bool envPinned = pick.Source == "env";
                            MemoryStore autoCandidate = new MemoryStore(_store.Root, full, _config.DataDir, envPinned ? "env" : "remembered");
                            StateDto autoState = await Task.Run(() => autoCandidate.GetState());
                            if (_closing || IsDisposed) return;
                            if (!envPinned) RootPreference.SavePython(_config.DataDir, full);
                            _store = autoCandidate;
                            _config.Python = full;
                            _config.PythonSource = autoCandidate.PythonSource;
                            HostLog.Write("python-auto source=" + pick.Source + " saved=" + (!envPinned ? "true" : "false"));
                            SendOk(id, new { cancelled = false, python = full, pythonVersion = version, envPinned = envPinned, state = autoState });
                            break;
                        }
                    case "note:add":
                        {
                            JObject draft = payload["draft"] as JObject;
                            var response = await Task.Run(() =>
                            {
                                string receipt = _store.AddNote(draft);
                                return new { receipt = receipt, state = _store.GetState() };
                            });
                            SendOk(id, response);
                            break;
                        }
                    case "inbox:consolidate":
                        {
                            bool dryRun = payload["dryRun"] != null && payload["dryRun"].Type == JTokenType.Boolean && (bool)payload["dryRun"];
                            if (dryRun)
                            {
                                string output = await Task.Run(() => _store.Consolidate(true));
                                SendOk(id, new { output = output });
                            }
                            else
                            {
                                var response = await Task.Run(() =>
                                {
                                    string output = _store.Consolidate(false);
                                    return new { output = output, state = _store.GetState() };
                                });
                                SendOk(id, response);
                            }
                            break;
                        }
                    default:
                        SendError(id, "UNKNOWN_METHOD", "不支持的请求");
                        break;
                }
            }
            catch (NotebookException ex)
            {
                SendError(id, ex.Code, ex.Message);
            }
            catch (Exception ex)
            {
                HostLog.Write("bridge-exception method=" + method + " type=" + ex.GetType().Name + " message=" + (ex.Message ?? "").Replace("\r", " ").Replace("\n", " "));
                SendError(id, "INTERNAL_ERROR", "内部错误，请稍后重试");
            }
            finally
            {
                if (acquired) _gate.Release();
            }
        }

        private void SendOk(string id, object result)
        {
            Post(new JObject { { "v", 1 }, { "id", id }, { "ok", true }, { "result", JToken.FromObject(result, JsonSerializer.Create(_json)) } });
        }

        private void SendError(string id, string code, string message)
        {
            Post(new JObject { { "v", 1 }, { "id", id }, { "ok", false }, { "error", new JObject { { "code", code ?? "ERROR" }, { "message", message ?? "操作失败" } } } });
        }

        private void Post(JObject envelope)
        {
            try
            {
                if (IsDisposed) return;
                if (InvokeRequired)
                {
                    BeginInvoke(new Action<JObject>(Post), envelope);
                    return;
                }
                if (_ready && _webView.CoreWebView2 != null) _webView.CoreWebView2.PostWebMessageAsJson(envelope.ToString(Formatting.None));
            }
            catch (Exception ex) { HostLog.Write("bridge-post-failed type=" + ex.GetType().Name); }
        }

        private void Fail(string message)
        {
            if (_fatalShown) return;
            _fatalShown = true;
            HostLog.Write("fatal-ui");
            if (_config.HideWindow)
            {
                Close();
                return;
            }
            MessageBox.Show(this, message, "记忆本", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }
}
