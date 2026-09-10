[CmdletBinding()]
param(
  [string]$Version,
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$releaseRoot = Join-Path $root 'release'

function Resolve-UnderRoot {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Parent
  )
  $full = [IO.Path]::GetFullPath($Path)
  $prefix = [IO.Path]::GetFullPath($Parent).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "路径超出允许范围：$full" }
  return $full
}

if ([string]::IsNullOrWhiteSpace($Version)) {
  $package = Get-Content -Raw -LiteralPath (Join-Path $root 'client/package.json') | ConvertFrom-Json
  $Version = [string]$package.version
}
if ([string]::IsNullOrWhiteSpace($Version)) { throw '版本号为空' }
if ([string]::IsNullOrWhiteSpace($OutputRoot)) { $OutputRoot = Join-Path $releaseRoot 'baselines' }
$output = Resolve-UnderRoot $OutputRoot $releaseRoot
New-Item -ItemType Directory -Force -Path $output | Out-Null

$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$stage = Join-Path $output (".stage-chat-for-world-alpha-$Version-$stamp")
$zip = Join-Path $output ("chat-for-world-alpha-baseline-$Version-$stamp.zip")
$manifestPath = Join-Path $output ("chat-for-world-alpha-baseline-$Version-$stamp.json")
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# 只封存源码、协议、计划和构建脚本；排除依赖、缓存、构建产物及本机 SDK 路径。
$sourceDirectories = @('client', 'server', 'mobile', 'mobile-gateway', 'android', 'scripts', 'docs')
$rootFiles = @('.gitignore', 'agent.md', 'readme.md', 'plan.md', 'stage-plan.md', 'history.md', 'demo.html', 'wrangler.jsonc')
$excluded = @(
  '/node_modules/', '/dist/', '/out/', '/\.wrangler/', '/\.gradle/', '/android/app/build/', '/android/build/',
  '/local.properties$'
)
$files = New-Object System.Collections.Generic.List[object]

foreach ($directory in $sourceDirectories) {
  $source = Join-Path $root $directory
  if (-not (Test-Path -LiteralPath $source)) { continue }
  Get-ChildItem -LiteralPath $source -File -Recurse -Force | ForEach-Object {
    $relative = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
    $skip = $false
    $matchPath = '/' + $relative
    foreach ($pattern in $excluded) { if ($matchPath -match $pattern) { $skip = $true; break } }
    if (-not $skip) { $files.Add($_) }
  }
}
foreach ($file in $rootFiles) {
  $source = Join-Path $root $file
  if (Test-Path -LiteralPath $source -PathType Leaf) { $files.Add((Get-Item -LiteralPath $source)) }
}

foreach ($file in $files) {
  $relative = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
  $destination = Join-Path $stage $relative
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
  Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
}

$commit = $null
$statusText = ''
try {
  $git = Get-Command git.exe -ErrorAction Stop
  $commit = (& $git.Source -C $root rev-parse HEAD 2>$null | Out-String).Trim()
  $statusText = (& $git.Source -C $root status --porcelain=v1 --untracked-files=all 2>$null | Out-String)
} catch { }
$statusHash = $null
$sha = [Security.Cryptography.SHA256]::Create()
try { $statusHash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($statusText)))).Replace('-', '') } finally { $sha.Dispose() }

$baseline = [ordered]@{
  schemaVersion = 1
  product = 'chat for world'
  version = $Version
  createdAt = (Get-Date).ToUniversalTime().ToString('o')
  sourceCommit = $commit
  sourceDirty = -not [string]::IsNullOrWhiteSpace($statusText)
  sourceStatusSha256 = $statusHash
  fileCount = $files.Count
  exclusions = @('node_modules', 'dist', 'out', '.wrangler', '.gradle', 'android/app/build', 'android/build', 'android/local.properties')
  purpose = 'Alpha 基线快照；用于后续改造前回滚和差异核对，不代表干净提交或可发布版本。'
}
$baseline | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $stage 'baseline.json') -Encoding utf8

Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
$baseline | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding utf8
Remove-Item -LiteralPath $stage -Recurse -Force

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash
Write-Host "Alpha 基线快照已生成：$zip" -ForegroundColor Green
Write-Host "SHA-256：$hash"
Write-Host "清单：$manifestPath"
