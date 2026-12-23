param(
    [string]$Out = '',
    [switch]$SingleFile
)

# Memory Notebook build: .NET Framework 4.8 csc (C# 5) + checked-in WebView2 SDK DLLs.
# No npm, no NuGet restore, no SDK install. Overwrites only files it owns inside $Out.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "csc.exe not found: $csc" }
$lib = Join-Path $root 'lib'
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$appSources = @(Get-ChildItem (Join-Path $root 'src\App\*.cs') | ForEach-Object { $_.FullName })

if ($SingleFile) {
    if (-not $Out) { $Out = Join-Path $root 'build\single\MemoryNotebook.exe' }
    $outFull = [System.IO.Path]::GetFullPath($Out)
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outFull) | Out-Null
    $coreSources = @(Get-ChildItem (Join-Path $root 'src\Core\*.cs') | ForEach-Object { $_.FullName })
    $singleArgs = @(
        '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001',
        '/main:MemoryNotebook.App.StandaloneBootstrap',
        "/out:$outFull",
        "/win32manifest:$root\src\App\app.manifest",
        "/win32icon:$root\assets\app.ico",
        "/res:$root\assets\app.ico,MemoryNotebook.App.Icon.ico",
        "/res:$lib\Newtonsoft.Json.dll,MemoryNotebook.Embedded.Newtonsoft.Json.dll",
        "/res:$lib\Microsoft.Web.WebView2.Core.dll,MemoryNotebook.Embedded.Microsoft.Web.WebView2.Core.dll",
        "/res:$lib\Microsoft.Web.WebView2.WinForms.dll,MemoryNotebook.Embedded.Microsoft.Web.WebView2.WinForms.dll",
        "/res:$lib\WebView2Loader.dll,MemoryNotebook.Embedded.WebView2Loader.dll",
        "/res:$root\wwwroot\index.html,MemoryNotebook.Embedded.wwwroot.index.html",
        "/res:$root\wwwroot\app.js,MemoryNotebook.Embedded.wwwroot.app.js",
        "/res:$root\wwwroot\styles.css,MemoryNotebook.Embedded.wwwroot.styles.css",
        "/r:$fw\System.dll", "/r:$fw\System.Core.dll", "/r:$fw\System.Drawing.dll", "/r:$fw\System.Windows.Forms.dll",
        "/r:$lib\Newtonsoft.Json.dll", "/r:$lib\Microsoft.Web.WebView2.Core.dll", "/r:$lib\Microsoft.Web.WebView2.WinForms.dll"
    ) + $coreSources + $appSources
    & $csc @singleArgs
    if ($LASTEXITCODE -ne 0) { throw 'Single-file build failed' }
    $file = Get-Item $outFull
    Write-Output ("SINGLE BUILD OK: {0:N0} bytes ({1:N2} MiB) -> {2}" -f $file.Length, ($file.Length / 1MB), $outFull)
    Write-Output ("  sha256 " + (Get-FileHash -Algorithm SHA256 $outFull).Hash.ToLowerInvariant())
    exit 0
}

if (-not $Out) { $Out = Join-Path $root 'build\app' }
$outFull = [System.IO.Path]::GetFullPath($Out)
New-Item -ItemType Directory -Force -Path $outFull | Out-Null
$wwwOut = Join-Path $outFull 'wwwroot'
New-Item -ItemType Directory -Force -Path $wwwOut | Out-Null

$coreSources = @(Get-ChildItem (Join-Path $root 'src\Core\*.cs') | ForEach-Object { $_.FullName })
$coreArgs = @(
    '/nologo', '/target:library', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001',
    "/out:$outFull\MemoryNotebook.Core.dll",
    '/r:System.dll', '/r:System.Core.dll', "/r:$lib\Newtonsoft.Json.dll"
) + $coreSources
& $csc @coreArgs
if ($LASTEXITCODE -ne 0) { throw 'Core build failed' }

$appArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001',
    '/main:MemoryNotebook.App.Program',
    "/out:$outFull\MemoryNotebook.exe",
    "/win32manifest:$root\src\App\app.manifest",
    "/win32icon:$root\assets\app.ico",
    "/res:$root\assets\app.ico,MemoryNotebook.App.Icon.ico",
    "/r:$fw\System.dll", "/r:$fw\System.Core.dll", "/r:$fw\System.Drawing.dll", "/r:$fw\System.Windows.Forms.dll",
    "/r:$outFull\MemoryNotebook.Core.dll", "/r:$lib\Newtonsoft.Json.dll",
    "/r:$lib\Microsoft.Web.WebView2.Core.dll", "/r:$lib\Microsoft.Web.WebView2.WinForms.dll"
) + $appSources
& $csc @appArgs
if ($LASTEXITCODE -ne 0) { throw 'App build failed' }

Copy-Item -Force (Join-Path $lib 'Newtonsoft.Json.dll') $outFull
Copy-Item -Force (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll') $outFull
Copy-Item -Force (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll') $outFull
Copy-Item -Force (Join-Path $lib 'WebView2Loader.dll') $outFull
Copy-Item -Recurse -Force (Join-Path $root 'wwwroot\*') $wwwOut
Copy-Item -Force (Join-Path $root 'assets\app.ico') (Join-Path $wwwOut 'app.ico')

$files = Get-ChildItem -Recurse -File $outFull
$total = ($files | Measure-Object Length -Sum).Sum
Write-Output ("BUILD OK: {0} files, {1:N1} KB -> {2}" -f $files.Count, ($total / 1024), $outFull)
$files | Sort-Object FullName | ForEach-Object {
    Write-Output ("  {0,8:N0}  {1}" -f $_.Length, $_.FullName.Substring($outFull.Length + 1))
}
