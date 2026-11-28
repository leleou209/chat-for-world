[CmdletBinding()]
param([string]$Version)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Version)) {
  $package = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'package.json') | ConvertFrom-Json
  $Version = [string]$package.version
}
if ([string]::IsNullOrWhiteSpace($Version)) { throw '后台版本号为空' }
$stage = Join-Path $PSScriptRoot "dist\chat-for-world-backend-$Version"
$zip = Join-Path $PSScriptRoot "dist\chat-for-world-backend-$Version.zip"

if (Test-Path -LiteralPath $stage) {
  $resolvedStage = [IO.Path]::GetFullPath($stage)
  $resolvedRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'dist'))
  if (-not $resolvedStage.StartsWith($resolvedRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw "拒绝清理范围外路径：$resolvedStage"
  }
  Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null

$files = @('src', 'systemd', 'node-server.mjs', 'node-storage.mjs', 'wrangler.toml', 'package.json', 'package-lock.json', 'deploy.ps1', 'login.mjs', 'SELF-HOST.md', 'ENVIRONMENTS.md')
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $stage $file) -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'package-release.ps1') -Destination (Join-Path $stage 'package-release.ps1') -Force

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
Write-Host "后台部署包已生成：$zip" -ForegroundColor Green
