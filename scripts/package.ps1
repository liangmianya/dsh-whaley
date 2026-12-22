$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') -Encoding utf8 | ConvertFrom-Json
if (-not $pkg.version) { throw 'package.json has no version' }

$dist = Join-Path $root 'dist'
$target = Join-Path $dist ("dsh-whaley-$($pkg.version).zip")
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$staging = Join-Path ([System.IO.Path]::GetTempPath()) ("whaley-package-" + [guid]::NewGuid().ToString('N'))
$folder = Join-Path $staging 'dsh-whaley'
New-Item -ItemType Directory -Force -Path $folder | Out-Null

try {
    foreach ($name in @('index.js', 'client.js', 'cordis.patch.yml', 'package.json', 'README.md', 'LICENSE', 'icon.svg', 'lib', 'companion', 'locale', 'docs')) {
        $source = Join-Path $root $name
        if (-not (Test-Path -LiteralPath $source)) { throw "Missing package entry: $name" }
        Copy-Item -LiteralPath $source -Destination (Join-Path $folder $name) -Recurse -Force
    }
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force }
    Compress-Archive -LiteralPath $folder -DestinationPath $target -CompressionLevel Optimal
    Write-Host "Packaged $target"
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
