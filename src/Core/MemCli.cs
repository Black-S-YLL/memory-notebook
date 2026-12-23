using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace MemoryNotebook.Core
{
    internal class CliResult
    {
        public int ExitCode;
        public string StdOut;
        public string StdErr;
        public string Combined
        {
            get
            {
                string text = ((StdErr ?? "") + "\n" + (StdOut ?? "")).Trim();
                if (text.Length > 2400) text = text.Substring(text.Length - 2400);
                return text;
            }
        }
    }

    /// <summary>Runs the official mem.py with an isolated, UTF-8 stdio.</summary>
    internal class MemCli
    {
        private readonly string _root;
        private readonly string _memPy;
        private readonly string _python;

        public MemCli(string root, string memPy, string python)
        {
            _root = root;
            _memPy = memPy;
            _python = python;
        }

        public string PythonPath { get { return _python; } }

        private static string QuoteArg(string arg)
        {
            if (arg == null) arg = "";
            if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
            StringBuilder sb = new StringBuilder();
            sb.Append('"');
            int backslashes = 0;
            foreach (char c in arg)
            {
                if (c == '\\')
                {
                    backslashes++;
                }
                else if (c == '"')
                {
                    sb.Append('\\', backslashes * 2 + 1);
                    sb.Append('"');
                    backslashes = 0;
                }
                else
                {
                    if (backslashes > 0) { sb.Append('\\', backslashes); backslashes = 0; }
                    sb.Append(c);
                }
            }
            if (backslashes > 0) sb.Append('\\', backslashes * 2);
            sb.Append('"');
            return sb.ToString();
        }

        public CliResult Run(string[] args, string stdinText, int timeoutMs)
        {
            StringBuilder cmd = new StringBuilder();
            cmd.Append("-X utf8 ").Append(QuoteArg(_memPy));
            foreach (string a in args) cmd.Append(' ').Append(QuoteArg(a));

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = _python;
            psi.Arguments = cmd.ToString();
            psi.WorkingDirectory = _root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.RedirectStandardInput = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = new UTF8Encoding(false);
            psi.StandardErrorEncoding = new UTF8Encoding(false);
            psi.EnvironmentVariables["PYTHONUTF8"] = "1";
            psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";

            Process process = new Process();
            process.StartInfo = psi;
            try
            {
                process.Start();
            }
            catch (Exception ex)
            {
                throw new NotebookException("无法启动记忆库脚本：" + ex.Message + "\r\n请检查 Python 路径：" + _python);
            }

            try
            {
                if (stdinText != null)
                {
                    byte[] bytes = new UTF8Encoding(false).GetBytes(stdinText);
                    process.StandardInput.BaseStream.Write(bytes, 0, bytes.Length);
                    process.StandardInput.BaseStream.Flush();
                }
                process.StandardInput.Close();

                Task<string> outTask = process.StandardOutput.ReadToEndAsync();
                Task<string> errTask = process.StandardError.ReadToEndAsync();
                if (!process.WaitForExit(timeoutMs))
                {
                    try { process.Kill(); } catch { }
                    throw new NotebookException("记忆库脚本执行超时，请稍后重试。");
                }
                process.WaitForExit();
                CliResult result = new CliResult();
                result.ExitCode = process.ExitCode;
                result.StdOut = outTask.Result ?? "";
                result.StdErr = errTask.Result ?? "";
                return result;
            }
            finally
            {
                process.Dispose();
            }
        }
    }
}
