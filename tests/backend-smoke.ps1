param(
    [Parameter(Mandatory = $true)][string]$Root,
    [string]$BuildDir = '',
    [string]$Python = $(if ($env:MEMORY_NOTEBOOK_PYTHON) { $env:MEMORY_NOTEBOOK_PYTHON } else { 'python' }),
    [string]$DataDir = ''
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
function Expect-VaultRejected($name, [string]$path, [string]$code) {
    $got = ''
    try {
        [void][MemoryNotebook.Core.RootPreference]::Validate($path)
    } catch {
        $ex = $_.Exception
        while ($ex -is [Management.Automation.MethodInvocationException] -and $ex.InnerException) { $ex = $ex.InnerException }
        if ($ex -is [MemoryNotebook.Core.NotebookException]) { $got = $ex.Code }
        else { Write-Output ("  unexpected exception: " + $ex.GetType().FullName) }
    }
    Check $name ($got -eq $code)
}

$before = $s.GetState()
Write-Output ("vault docs=" + $before.Docs.Count + " pending=" + $before.Pending.Count + " health=" + $before.Health.Ok)
Check 'core version is 1.0.2' ($before.AppVersion -eq '1.0.2')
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
$suffix = [Guid]::NewGuid().ToString('N').Substring(0, 8)
$lessonTitle = "Notebook smoke lesson $suffix"
$decisionTitle = "Notebook smoke decision $suffix"
$journal = '{"type":"journal","title":"\u8bb0\u5fc6\u672c\u5192\u70df\u6d4b\u8bd5","text":"\u8bb0\u4f4f\u8fd9\u6761 \u2713","topic":"notebook.smoke","tags":["smoke","smoke","\u8bb0\u5fc6\u672c"],"confidence":0.75}'
$receipt = $s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse($journal))
Write-Output ("add journal receipt: " + $receipt)
Check 'journal add returns receipt' ($receipt.Length -gt 0)
$lessonJson = '{"type":"lesson","title":"' + $lessonTitle + '","text":"Validate before writing.","topic":"notebook.smoke","tags":["smoke"],"confidence":0.65}'
$decisionJson = '{"type":"decision","title":"' + $decisionTitle + '","text":"Writes go through mem.py only.","topic":"notebook.smoke","tags":["smoke"],"confidence":0.9}'
[void]$s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse($lessonJson))
[void]$s.AddNote([Newtonsoft.Json.Linq.JObject]::Parse($decisionJson))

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
    if ($d.Title -eq $lessonTitle -and $d.Type -eq 'lesson' -and $d.Topic -eq 'notebook.smoke') { $foundLesson = $true }
    if ($d.Title -eq $decisionTitle -and $d.Type -eq 'decision' -and $d.Topic -eq 'notebook.smoke') { $foundDecision = $true }
}
Check 'journal timeline contains unicode body after consolidate' $foundJournal
Check 'lesson document is readable' $foundLesson
Check 'decision document is readable' $foundDecision
$stillPending = $false
foreach ($p in $after.Pending) { if ($p.Title -eq $title) { $stillPending = $true } }
Check 'journal no longer pending' (-not $stillPending)

# ---- v1.0.1: vault selection validation and remembered location ----
if (-not $DataDir) { $DataDir = Join-Path (Split-Path -Parent ([IO.Path]::GetFullPath($Root))) ('prefs-' + [Guid]::NewGuid().ToString('N').Substring(0, 10)) }
$dataFull = [IO.Path]::GetFullPath($DataDir)
[void][IO.Directory]::CreateDirectory($dataFull)
$vaultFull = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
Check 'valid vault is normalized' ([MemoryNotebook.Core.RootPreference]::Validate($Root) -eq $vaultFull)
Check 'valid vault with trailing slash is normalized' ([MemoryNotebook.Core.RootPreference]::Validate($Root + '\') -eq $vaultFull)
Expect-VaultRejected 'reject empty vault path' '' 'INVALID_VAULT'
$emptyDir = Join-Path $dataFull 'not-a-vault-empty'
[void][IO.Directory]::CreateDirectory($emptyDir)
Expect-VaultRejected 'reject folder without memory directory' $emptyDir 'INVALID_VAULT'
$missingDir = Join-Path $dataFull 'no-such-vault'
Expect-VaultRejected 'reject nonexistent vault folder' $missingDir 'INVALID_VAULT'
$noCli = Join-Path $dataFull 'vault-without-cli'
[void][IO.Directory]::CreateDirectory((Join-Path $noCli 'memory'))
Expect-VaultRejected 'reject vault without scripts/mem.py' $noCli 'INVALID_VAULT'
$secondVault = Join-Path $dataFull 'second-vault'
[void][IO.Directory]::CreateDirectory((Join-Path $secondVault 'memory'))
[void][IO.Directory]::CreateDirectory((Join-Path $secondVault 'scripts'))
[IO.File]::WriteAllText((Join-Path $secondVault 'scripts\mem.py'), "# test vault marker`n")
$secondFull = [IO.Path]::GetFullPath($secondVault).TrimEnd('\', '/')
Check 'minimal vault with memory and mem.py is accepted' ([MemoryNotebook.Core.RootPreference]::Validate($secondVault) -eq $secondFull)

$prefPath = Join-Path $dataFull 'preferences.json'
Check 'preference path lives in app data dir' ([MemoryNotebook.Core.RootPreference]::FilePath($dataFull) -eq $prefPath)
Check 'missing preference loads as null' ($null -eq [MemoryNotebook.Core.RootPreference]::Load($dataFull))
[MemoryNotebook.Core.RootPreference]::Save($dataFull, $vaultFull)
Check 'preference file written' (Test-Path -LiteralPath $prefPath)
$savedJson = Get-Content -Raw -Encoding UTF8 -LiteralPath $prefPath | ConvertFrom-Json
Check 'preference stores version and normalized root' ([int]$savedJson.version -eq 1 -and $savedJson.root -eq $vaultFull)
Check 'saved preference round-trips' ([MemoryNotebook.Core.RootPreference]::Load($dataFull) -eq $vaultFull)
[MemoryNotebook.Core.RootPreference]::Save($dataFull, $secondFull)
Check 'saving again replaces previous preference atomically' ([MemoryNotebook.Core.RootPreference]::Load($dataFull) -eq $secondFull -and -not (Test-Path -LiteralPath ($prefPath + '.tmp')))
[MemoryNotebook.Core.RootPreference]::Save($dataFull, $vaultFull)

$corruptDir = Join-Path $dataFull 'corrupt-prefs'
[void][IO.Directory]::CreateDirectory($corruptDir)
[IO.File]::WriteAllText((Join-Path $corruptDir 'preferences.json'), '{not json', [Text.UTF8Encoding]::new($false))
Check 'unreadable preference is ignored instead of crashing' ($null -eq [MemoryNotebook.Core.RootPreference]::Load($corruptDir))

$oldRootEnv = [Environment]::GetEnvironmentVariable('MEMORY_NOTEBOOK_ROOT', 'Process')
try {
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_ROOT', $null, 'Process')
    Check 'remembered root is used when env is absent' ([MemoryNotebook.Core.MemoryStore]::ResolveRoot($dataFull) -eq $vaultFull)
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_ROOT', $secondFull, 'Process')
    Check 'environment root still overrides remembered root' ([MemoryNotebook.Core.MemoryStore]::ResolveRoot($dataFull) -eq $secondFull)
    $pinnedStore = New-Object MemoryNotebook.Core.MemoryStore($secondFull, $Python)
    Check 'host state marks environment-pinned root' ($pinnedStore.RootPinnedByEnv -eq $true)
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_ROOT', $null, 'Process')
    $freeStore = New-Object MemoryNotebook.Core.MemoryStore($secondFull, $Python)
    Check 'host state does not mark a selected root as env-pinned' ($freeStore.RootPinnedByEnv -eq $false)
} finally {
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_ROOT', $oldRootEnv, 'Process')
}

# ---- v1.0.2: remembered Python, discovery precedence and state metadata ----
$pyPrefDir = Join-Path $dataFull ('python-prefs-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$fakeVendor = Join-Path $pyPrefDir 'vendor'
[void][IO.Directory]::CreateDirectory($fakeVendor)
$fakePython = [IO.Path]::GetFullPath((Join-Path $fakeVendor 'python.exe'))
[IO.File]::WriteAllText($fakePython, 'fake executable marker')
Check 'missing remembered python loads as null' ($null -eq [MemoryNotebook.Core.RootPreference]::LoadPython($pyPrefDir))
[MemoryNotebook.Core.RootPreference]::Save($pyPrefDir, $vaultFull)
[MemoryNotebook.Core.RootPreference]::SavePython($pyPrefDir, $fakePython)
Check 'remembered python round-trips' ([MemoryNotebook.Core.RootPreference]::LoadPython($pyPrefDir) -eq $fakePython)
Check 'saving python preserves chosen root' ([MemoryNotebook.Core.RootPreference]::Load($pyPrefDir) -eq $vaultFull)
$bothPrefs = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $pyPrefDir 'preferences.json') | ConvertFrom-Json
Check 'preferences store root and python together' ([int]$bothPrefs.version -eq 1 -and $bothPrefs.root -eq $vaultFull -and $bothPrefs.python -eq $fakePython)
[MemoryNotebook.Core.RootPreference]::Save($pyPrefDir, $secondFull)
Check 'saving root again preserves remembered python' ([MemoryNotebook.Core.RootPreference]::LoadPython($pyPrefDir) -eq $fakePython -and [MemoryNotebook.Core.RootPreference]::Load($pyPrefDir) -eq $secondFull)
[MemoryNotebook.Core.RootPreference]::Save($pyPrefDir, $vaultFull)
$rememberedPick = [MemoryNotebook.Core.PythonLocator]::Resolve($pyPrefDir)
Check 'remembered python is selected before PATH or registry' ($rememberedPick.Source -eq 'remembered' -and $rememberedPick.Path -eq $fakePython)
$autoPick = [MemoryNotebook.Core.PythonLocator]::Auto($pyPrefDir)
Check 'auto discovery ignores remembered manual python' ($autoPick.Source -ne 'remembered' -and $autoPick.Path -ne $fakePython)

$oldPyEnv = [Environment]::GetEnvironmentVariable('MEMORY_NOTEBOOK_PYTHON', 'Process')
$fakeEnvPython = [IO.Path]::GetFullPath((Join-Path $pyPrefDir 'env-python.exe'))
[IO.File]::WriteAllText($fakeEnvPython, 'fake env executable marker')
try {
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_PYTHON', $fakeEnvPython, 'Process')
    $envPick = [MemoryNotebook.Core.PythonLocator]::Resolve($pyPrefDir)
    $envAutoPick = [MemoryNotebook.Core.PythonLocator]::Auto($pyPrefDir)
    Check 'environment python overrides remembered choice' ($envPick.Source -eq 'env' -and $envPick.Path -eq $fakeEnvPython)
    Check 'environment python also wins during auto discovery' ($envAutoPick.Source -eq 'env' -and $envAutoPick.Path -eq $fakeEnvPython)
} finally {
    [Environment]::SetEnvironmentVariable('MEMORY_NOTEBOOK_PYTHON', $oldPyEnv, 'Process')
}

$missingPrefDir = Join-Path $dataFull ('missing-python-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$missingPython = [IO.Path]::GetFullPath((Join-Path $missingPrefDir 'gone\python.exe'))
[MemoryNotebook.Core.RootPreference]::SavePython($missingPrefDir, $missingPython)
$afterMissing = [MemoryNotebook.Core.PythonLocator]::Resolve($missingPrefDir)
Check 'missing remembered python is skipped safely' ($afterMissing.Path -ne $missingPython -and $afterMissing.Source -ne 'remembered')

[MemoryNotebook.Core.RootPreference]::ClearPython($pyPrefDir)
Check 'clearing python preserves remembered root' ($null -eq [MemoryNotebook.Core.RootPreference]::LoadPython($pyPrefDir) -and [MemoryNotebook.Core.RootPreference]::Load($pyPrefDir) -eq $vaultFull -and -not (Test-Path -LiteralPath ((Join-Path $pyPrefDir 'preferences.json') + '.tmp')))

$stateStore = New-Object MemoryNotebook.Core.MemoryStore($Root, $Python, $dataFull, 'configured')
$stateWithSettings = $stateStore.GetState()
Check 'state exposes app data and python settings' ($stateWithSettings.AppVersion -eq '1.0.2' -and $stateWithSettings.DataDir -eq $dataFull -and $stateWithSettings.Python -eq $Python -and $stateWithSettings.PythonSource -eq 'configured')

if ($failures.Count -gt 0) { Write-Output ("RESULT FAIL count=" + $failures.Count); exit 1 }
Write-Output 'RESULT PASS'
