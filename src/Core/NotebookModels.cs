using System;
using System.Collections.Generic;

namespace MemoryNotebook.Core
{
    /// <summary>A user-facing error whose message is safe to show in the notebook UI.</summary>
    public class NotebookException : Exception
    {
        public string Code { get; private set; }
        public NotebookException(string message) : this("INVALID_INPUT", message) { }
        public NotebookException(string code, string message) : base(message) { Code = code ?? "ERROR"; }
    }

    public class DocDto
    {
        public string Uid { get; set; }
        public string Type { get; set; }
        public string Title { get; set; }
        public string Status { get; set; }
        public string Created { get; set; }
        public string Updated { get; set; }
        public double? Confidence { get; set; }
        public List<string> Source { get; set; }
        public List<string> Tags { get; set; }
        public string Sensitivity { get; set; }
        public string Topic { get; set; }
        public string Project { get; set; }
        public string ReviewAfter { get; set; }
        public bool IsStale { get; set; }
        public string Zone { get; set; }
        public string Path { get; set; }
        public string Body { get; set; }
        public List<string> Links { get; set; }
        public List<string> Supersedes { get; set; }
        public List<string> SupersededBy { get; set; }
        public List<string> Related { get; set; }
    }

    public class InboxDto
    {
        public string Id { get; set; }
        public string Ts { get; set; }
        public string Type { get; set; }
        public string Title { get; set; }
        public string Text { get; set; }
        public string Status { get; set; }
        public string Topic { get; set; }
        public string Project { get; set; }
        public List<string> Source { get; set; }
        public List<string> Tags { get; set; }
        public double? Confidence { get; set; }
    }

    public class StatsDto
    {
        public int TotalDocs { get; set; }
        public int Pending { get; set; }
        public int Stale { get; set; }
        public Dictionary<string, int> ByType { get; set; }
        public Dictionary<string, int> ByZone { get; set; }
        public string LastUpdated { get; set; }
    }

    public class HealthDto
    {
        public bool Ok { get; set; }
        public int ExitCode { get; set; }
        public string Summary { get; set; }
        public string CheckedAt { get; set; }
        public string Output { get; set; }
    }

    public class StateDto
    {
        public string Root { get; set; }
        public string MemPy { get; set; }
        public string GeneratedAt { get; set; }
        public string AppVersion { get; set; }
        public bool RootPinnedByEnv { get; set; }
        public string DataDir { get; set; }
        public string Python { get; set; }
        public string PythonSource { get; set; }
        public List<DocDto> Docs { get; set; }
        public List<InboxDto> Pending { get; set; }
        public List<string> Projects { get; set; }
        public StatsDto Stats { get; set; }
        public HealthDto Health { get; set; }
    }
}
