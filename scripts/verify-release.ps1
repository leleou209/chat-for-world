[CmdletBinding()]
param(
  [string]$ManifestPath,
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

function Resolve-UnderRoot {
  param([Parameter(Mandatory = $true)][string]$Path)
  $full = [IO.Path]::GetFullPath($Path)
  $rootPrefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $full.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "清单路径超出项目根目录：$full"
  }
  return $full
}

if ([string]::IsNullOrWhiteSpace($ManifestPath)) {
  $clientPackage = Get-Content -Raw -LiteralPath (Join-Path $root 'client/package.json') | ConvertFrom-Json
  $ManifestPath = Join-Path $root ("release/chat-for-world-{0}/manifest.json" -f $clientPackage.version)
} elseif (-not [IO.Path]::IsPathRooted($ManifestPath)) {
  $ManifestPath = Join-Path $root $ManifestPath
}

$manifestFile = Resolve-UnderRoot $ManifestPath
if (-not (Test-Path -LiteralPath $manifestFile)) { throw "找不到 manifest：$manifestFile" }
$manifest = Get-Content -Raw -LiteralPath $manifestFile | ConvertFrom-Json
if ([int]$manifest.schemaVersion -ne 1) { throw "不支持的 manifest schemaVersion：$($manifest.schemaVersion)" }
if ([string]::IsNullOrWhiteSpace([string]$manifest.version)) { throw 'manifest 缺少版本号' }
if (-not $manifest.artifacts -or $manifest.artifacts.Count -lt 1) { throw 'manifest 没有产物' }

if ([bool]$manifest.sourceDirty) {
  if (-not $AllowDirty) {
    throw 'manifest 标记 sourceDirty=true；如需验证本地联调包，请显式传入 -AllowDirty'
  }
  Write-Warning '该产物来自脏工作区，仅允许作为联调包使用。'
}

$checked = 0
foreach ($artifact in $manifest.artifacts) {
  $relative = [string]$artifact.path
  if ([string]::IsNullOrWhiteSpace($relative) -or [IO.Path]::IsPathRooted($relative)) {
    throw "产物路径必须是项目内相对路径：$relative"
  }
  $artifactFile = Resolve-UnderRoot (Join-Path $root $relative)
  if (-not (Test-Path -LiteralPath $artifactFile)) { throw "产物不存在：$relative" }
  if ([string]$artifact.sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw "SHA-256 格式无效：$relative" }
  $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifactFile).Hash
  if (-not $actualHash.Equals([string]$artifact.sha256, [StringComparison]::OrdinalIgnoreCase)) {
    throw "SHA-256 不匹配：$relative"
  }
  $actualBytes = (Get-Item -LiteralPath $artifactFile).Length
  if ([int64]$artifact.bytes -ne $actualBytes) { throw "字节数不匹配：$relative" }
  $checked++
  Write-Host ("OK {0} ({1})" -f $relative, $actualBytes)
}

Write-Host ("发布清单校验通过：版本 {0}，产物 {1} 个，sourceDirty={2}" -f $manifest.version, $checked, [bool]$manifest.sourceDirty) -ForegroundColor Green
