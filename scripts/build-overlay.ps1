param(
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sourceDir = Join-Path $root 'companion'
$source = Join-Path $sourceDir 'VoicePilotOverlay.cs'
if (-not $OutputPath) { $OutputPath = Join-Path $sourceDir 'VoicePilotOverlay.exe' }

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
    throw 'C# compiler not found. This build script requires Windows with .NET Framework 4.x.'
}

& $csc /nologo /target:winexe /optimize+ "/out:$OutputPath" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll $source
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

Write-Host "Built $OutputPath"
