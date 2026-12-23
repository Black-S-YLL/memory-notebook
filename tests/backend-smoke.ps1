param(
    [Parameter(Mandatory = $true)][string]$Root,
    [string]$BuildDir = '',
    [string]$Python = $(if ($env:MEMORY_NOTEBOOK_PYTHON) { $env:MEMORY_NOTEBOOK_PYTHON } else { 'python' })
)
# Backend acceptance smoke test. ALWAYS pass a disposable COPY of a vault:
# this script deliberately writes through MemoryStore -> mem.py add / consolidate.
$ErrorActionPreference = 'Stop'
if (-not $BuildDir) { $BuildDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'build\app' }
$rootDir = $PSScriptRoot
[void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $BuildDir 'Newtonsoft.Json.dll')))
[void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $BuildDir 'MemoryNotebook.Core.dll')))
$s = New-Object MemoryNotebook.Core.MemoryStore($Root, $Python)
$failures = New-Object System.Collections.Generic.List[string]
function Check($name, $condition) {
    if ($condition) { Write-Output ("PASS " + $name) }
    else { Write-Output ("FAIL " + $name); $failures.Add($name) }
}
function Expect-Rejected($name, [string]$json) {
    $rejected = $false
    try {
        [void]$s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse($json))
    } catch {
        $ex = $_.Exception
        while ($ex -is [Management.Automation.MethodInvocationException] -and $ex.InnerException) { $ex = $ex.InnerException }
        if ($ex -is [MemoryNotebook.Core.NotebookException]) { $rejected = $true }
        else { Write-Output ("  unexpected exception: " + $ex.GetType().FullName) }
    }
    Check $name $rejected
}

$before = $s.GetState()
Write-Output ("vault docs=" + $before.Docs.Count + " pending=" + $before.Pending.Count + " health=" + $before.Health.Ok)
Check 'health verify passes' ([bool]$before.Health.Ok)

Expect-Rejected 'reject bad type' '{"type":"note","title":"x","text":"y"}'
Expect-Rejected 'reject empty title' '{"type":"journal","title":"","text":"y"}'
Expect-Rejected 'reject decision without topic' '{"type":"decision","title":"x","text":"y"}'
Expect-Rejected 'reject invalid topic' '{"type":"lesson","title":"x","text":"y","topic":"Bad Topic!"}'
Expect-Rejected 'reject unknown project' '{"type":"journal","title":"x","text":"y","project":"no-such-project"}'
Expect-Rejected 'reject confidence zero' '{"type":"journal","title":"x","text":"y","confidence":0}'
Expect-Rejected 'reject overlong title' ('{"type":"journal","title":"' + ('x' * 81) + '","text":"y"}')
Expect-Rejected 'reject too many tags' '{"type":"journal","title":"x","text":"y","tags":["1","2","3","4","5","6","7","8","9"]}'

$mid = $s.GetState()
Check 'invalid drafts do not write inbox' ($mid.Pending.Count -eq $before.Pending.Count -and $mid.Docs.Count -eq $before.Docs.Count)

$title = -join ([char[]](0x8BB0,0x5FC6,0x672C,0x5192,0x70DF,0x6D4B,0x8BD5))
$text = -join ([char[]](0x8BB0,0x4F4F,0x8FD9,0x6761))
$journal = '{"type":"journal","title":"\u8bb0\u5fc6\u672c\u5192\u70df\u6d4b\u8bd5","text":"\u8bb0\u4f4f\u8fd9\u6761 \u2713","topic":"notebook.smoke","tags":["smoke","smoke","\u8bb0\u5fc6\u672c"],"confidence":0.75}'
$receipt = $s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse($journal))
Write-Output ("add journal receipt: " + $receipt)
Check 'journal add returns receipt' ($receipt.Length -gt 0)
[void]$s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse('{"type":"lesson","title":"Notebook smoke lesson","text":"Validate before writing.","topic":"notebook.smoke","tags":["smoke"],"confidence":0.65}'))
[void]$s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse('{"type":"decision","title":"Notebook smoke decision","text":"Writes go through mem.py only.","topic":"notebook.smoke","tags":["smoke"],"confidence":0.9}'))

$afterAdd = $s.GetState()
Check 'three adds increase pending by three' ($afterAdd.Pending.Count -eq $before.Pending.Count + 3)
$hit = $null
foreach ($p in $afterAdd.Pending) { if ($p.Title -eq $title) { $hit = $p } }
Check 'unicode title round-trips through inbox' ($hit -ne $null)
if ($hit -ne $null) {
    Check 'pending text round-trips unicode' ($hit.Text.Contains($text))
    Check 'pending timestamp stays a plain ISO string' ($hit.Ts -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$')
    Check 'pending type/topic/project/confidence kept' ($hit.Type -eq 'journal' -and $hit.Topic -eq 'notebook.smoke' -and [string]::IsNullOrEmpty($hit.Project) -and [Math]::Abs($hit.Confidence - 0.75) -lt 0.0001)
    Check 'tags deduplicated' ($hit.Tags.Count -eq 2)
    Check 'source is human-attributed' ($hit.Source.Count -eq 1 -and $hit.Source[0].Contains('human:') -and $hit.Source[0].Length -gt 6)
}

$dry = $s.Consolidate($true)
Write-Output ("dry-run: " + $dry.Substring(0, [Math]::Min(220, $dry.Length)))
$afterDry = $s.GetState()
Check 'dry-run leaves pending and docs unchanged' ($afterDry.Pending.Count -eq $afterAdd.Pending.Count -and $afterDry.Docs.Count -eq $afterAdd.Docs.Count)

$result = $s.Consolidate($false)
Write-Output ("consolidate: " + $result.Substring(0, [Math]::Min(260, $result.Length)))
$after = $s.GetState()
Write-Output ("vault after docs=" + $after.Docs.Count + " pending=" + $after.Pending.Count + " health=" + $after.Health.Ok + " " + $after.Health.Summary)
Check 'pending decreased after consolidate' ($after.Pending.Count -lt $afterAdd.Pending.Count)
Check 'documents increased after consolidate' ($after.Docs.Count -gt $afterAdd.Docs.Count)
Check 'health verify still passes after write' ([bool]$after.Health.Ok)
$foundJournal = $false; $foundLesson = $false; $foundDecision = $false
foreach ($d in $after.Docs) {
    # mem.py consolidates journal entries as timeline bullets under the daily journal;
    # the title/topic stay in the inbox receipt, while the body text lands in the timeline.
    if ($d.Type -eq 'journal' -and $d.Body.Contains($text)) { $foundJournal = $true }
    if ($d.Title -eq 'Notebook smoke lesson' -and $d.Type -eq 'lesson' -and $d.Topic -eq 'notebook.smoke') { $foundLesson = $true }
    if ($d.Title -eq 'Notebook smoke decision' -and $d.Type -eq 'decision' -and $d.Topic -eq 'notebook.smoke') { $foundDecision = $true }
}
Check 'journal timeline contains unicode body after consolidate' $foundJournal
Check 'lesson document is readable' $foundLesson
Check 'decision document is readable' $foundDecision
$stillPending = $false
foreach ($p in $after.Pending) { if ($p.Title -eq $title) { $stillPending = $true } }
Check 'journal no longer pending' (-not $stillPending)

if ($failures.Count -gt 0) { Write-Output ("RESULT FAIL count=" + $failures.Count); exit 1 }
Write-Output 'RESULT PASS'
