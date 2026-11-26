[CmdletBinding()]
param(
  [switch]$SkipWindows,
  [switch]$SkipAndroid,
  [switch]$SkipBackend,
  [switch]$SkipChecks,
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$clientRoot = Join-Path $root 'client'
$androidRoot = Join-Path $root 'android'
$serverRoot = Join-Path $root 'server'
$releaseRoot = Join-Path $root 'release'

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$File,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory = $true)][string]$WorkingDirectory
  )
  Push-Location $WorkingDirectory
  try {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) {
      throw "命令失败（$LASTEXITCODE）：$File $($Arguments -join ' ')"
    }
  } finally {
    Pop-Location
  }
}

function Assert-Within {
  param([string]$Path, [string]$Parent)
  $fullPath = [IO.Path]::GetFullPath($Path)
  $fullParent = [IO.Path]::GetFullPath($Parent).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $fullPath.StartsWith($fullParent, [StringComparison]::OrdinalIgnoreCase)) {
    throw "拒绝操作范围外路径：$fullPath"
  }
  return $fullPath
}

if (-not (Test-Path -LiteralPath (Join-Path $clientRoot 'package.json'))) {
  throw "找不到客户端 package.json：$clientRoot"
}
$clientPackage = Get-Content -Raw -LiteralPath (Join-Path $clientRoot 'package.json') | ConvertFrom-Json
$version = [string]$clientPackage.version
if ([string]::IsNullOrWhiteSpace($version)) { throw '客户端版本号为空' }

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
  $OutputRoot = Join-Path $releaseRoot "chat-for-world-$version"
}
$output = Assert-Within $OutputRoot $releaseRoot
if (Test-Path -LiteralPath $output) {
  # 只清理 release/ 下由本脚本生成的同版本目录，避免误删工作区其它内容。
  Remove-Item -LiteralPath $output -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $output | Out-Null

$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue)
if (-not $npm) { $npm = Get-Command npm -ErrorAction Stop }
$powershell = (Get-Command pwsh -ErrorAction SilentlyContinue)
if (-not $powershell) { $powershell = Get-Command powershell -ErrorAction Stop }
$artifacts = @()

function Add-Artifact {
  param([string]$Path, [string]$Platform, [string]$Kind)
  if (-not (Test-Path -LiteralPath $Path)) { throw "构建产物不存在：$Path" }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash
  $script:artifacts += [pscustomobject]@{
    platform = $Platform
    kind = $Kind
    path = [IO.Path]::GetFullPath($Path).Substring($root.Length + 1).Replace('\', '/')
    sha256 = $hash
    bytes = (Get-Item -LiteralPath $Path).Length
  }
}

if (-not $SkipChecks) {
  $syntaxFiles = @(
    'client/renderer/js/app.js',
    'client/renderer/js/net.js',
    'client/attachments.js',
    'mobile/app.js',
    'mobile/net.js',
    'server/src/worker.js',
    'server/src/dos.js',
    'scripts/test-prune.mjs',
    'scripts/test-schema.mjs',
    'scripts/test-recovery.mjs',
    'scripts/test-devices.mjs',
    'scripts/check-plan.mjs',
    'scripts/test-attachment-schema.mjs',
    'scripts/test-attachment-controls.mjs',
    'scripts/test-android-file-chooser.mjs',
    'scripts/test-attachment-thumbnail.mjs',
    'scripts/test-share-queue.mjs',
    'scripts/test-attachment-resource-guards.mjs',
    'scripts/test-attachment-resume.mjs',
    'scripts/test-mobile-attachment-binary.mjs',
    'scripts/test-mobile-file-share.mjs',
    'scripts/test-mobile-x25519.mjs'
  )
  foreach ($relative in $syntaxFiles) {
    Invoke-Checked -File 'node' -Arguments @('--check', $relative) -WorkingDirectory $root
  }
  Invoke-Checked -File 'git' -Arguments @('diff', '--check') -WorkingDirectory $root
  Invoke-Checked -File 'node' -Arguments @('scripts/check-plan.mjs') -WorkingDirectory $root
}

if (-not $SkipWindows) {
  Invoke-Checked -File $npm.Source -Arguments @('run', 'dist') -WorkingDirectory $clientRoot
  $windowsOutput = Join-Path $output 'windows'
  New-Item -ItemType Directory -Force -Path $windowsOutput | Out-Null
  $setup = Join-Path $clientRoot "dist/chat-for-world-setup-$version.exe"
  $portable = Join-Path $clientRoot "dist/chat-for-world-portable-$version.exe"
  Copy-Item -LiteralPath $setup -Destination (Join-Path $windowsOutput (Split-Path $setup -Leaf)) -Force
  Copy-Item -LiteralPath $portable -Destination (Join-Path $windowsOutput (Split-Path $portable -Leaf)) -Force
  $launcherScript = Join-Path $clientRoot 'launcher/build-launcher.ps1'
  if (Test-Path -LiteralPath $launcherScript) {
    Invoke-Checked -File $powershell.Source -Arguments @('-ExecutionPolicy', 'Bypass', '-File', $launcherScript) -WorkingDirectory $clientRoot
    $launcher = Join-Path $clientRoot 'dist/chat-for-world-launcher.exe'
    if (Test-Path -LiteralPath $launcher) {
      Copy-Item -LiteralPath $launcher -Destination (Join-Path $windowsOutput (Split-Path $launcher -Leaf)) -Force
    }
  }
  Add-Artifact (Join-Path $windowsOutput (Split-Path $setup -Leaf)) 'windows' 'nsis'
  Add-Artifact (Join-Path $windowsOutput (Split-Path $portable -Leaf)) 'windows' 'portable'
  $launcherCopy = Join-Path $windowsOutput 'chat-for-world-launcher.exe'
  if (Test-Path -LiteralPath $launcherCopy) { Add-Artifact $launcherCopy 'windows' 'launcher' }
}

if (-not $SkipAndroid) {
  $gradle = Join-Path $androidRoot 'gradlew.bat'
  if (-not (Test-Path -LiteralPath $gradle)) { throw "找不到 Android Gradle Wrapper：$gradle" }
  Invoke-Checked -File $gradle -Arguments @('assembleDebug', '--quiet') -WorkingDirectory $androidRoot
  $androidOutput = Join-Path $output 'android'
  New-Item -ItemType Directory -Force -Path $androidOutput | Out-Null
  $apk = Join-Path $androidRoot 'app/build/outputs/apk/debug/app-debug.apk'
  $apkCopy = Join-Path $androidOutput "chat-for-world-mobile-debug-$version.apk"
  Copy-Item -LiteralPath $apk -Destination $apkCopy -Force
  Add-Artifact $apkCopy 'android' 'debug-apk'
}

if (-not $SkipBackend) {
  $backendScript = Join-Path $serverRoot 'package-release.ps1'
  Invoke-Checked -File $powershell.Source -Arguments @('-ExecutionPolicy', 'Bypass', '-File', $backendScript, '-Version', $version) -WorkingDirectory $serverRoot
  $backendOutput = Join-Path $output 'backend'
  New-Item -ItemType Directory -Force -Path $backendOutput | Out-Null
  $backendZip = Join-Path $serverRoot "dist/chat-for-world-backend-$version.zip"
  $backendCopy = Join-Path $backendOutput "chat-for-world-backend-$version.zip"
  Copy-Item -LiteralPath $backendZip -Destination $backendCopy -Force
  Add-Artifact $backendCopy 'server' 'worker-source-zip'
}

$commit = $null
$worktreeStatus = ''
try {
  $git = Get-Command git.exe -ErrorAction Stop
  $commit = (& $git.Source -C $root rev-parse HEAD 2>$null | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($commit)) { $commit = $null }
  $worktreeStatus = (& $git.Source -C $root status --porcelain=v1 --untracked-files=all 2>$null | Out-String)
} catch { $commit = $null }

$statusHash = $null
try {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $statusHash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($worktreeStatus)))).Replace('-', '')
  } finally {
    $sha.Dispose()
  }
} catch { $statusHash = $null }

function Get-VersionText {
  param([string]$File, [string[]]$Arguments = @())
  try {
    $value = (& $File @Arguments 2>$null | Select-Object -First 1 | Out-String).Trim()
    if (-not [string]::IsNullOrWhiteSpace($value)) { return $value }
  } catch { }
  return $null
}

$wranglerDeclared = $null
try {
  $serverPackage = Get-Content -Raw -LiteralPath (Join-Path $serverRoot 'package.json') | ConvertFrom-Json
  $wranglerDeclared = [string]$serverPackage.devDependencies.wrangler
} catch { }

$androidGradleVersion = $null
$gradleProperties = Join-Path $androidRoot 'gradle/wrapper/gradle-wrapper.properties'
if (Test-Path -LiteralPath $gradleProperties) {
  $gradleText = Get-Content -Raw -LiteralPath $gradleProperties
  if ($gradleText -match 'gradle-([^/-]+)-') { $androidGradleVersion = $Matches[1] }
}

$toolchain = [ordered]@{
  node = Get-VersionText 'node' @('--version')
  npm = Get-VersionText $npm.Source @('--version')
  powershell = $PSVersionTable.PSVersion.ToString()
  wranglerDeclared = $wranglerDeclared
  androidGradle = $androidGradleVersion
}

$manifest = [ordered]@{
  schemaVersion = 1
  product = 'chat for world'
  version = $version
  generatedAt = (Get-Date).ToUniversalTime().ToString('o')
  sourceCommit = $commit
  sourceDirty = -not [string]::IsNullOrWhiteSpace($worktreeStatus)
  sourceStatusSha256 = $statusHash
  toolchain = $toolchain
  buildMode = 'local-unsigned'
  artifacts = @($artifacts)
  limitations = @(
    'Windows 与 Android 当前为联调产物，未完成代码签名或 release keystore。',
    '构建成功不代表双设备通过；请按 stage-plan.md 归档设备与网络证据。'
  )
}
$manifestPath = Join-Path $output 'manifest.json'
$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding utf8

# 固定统一产物出口：release/latest/（固定文件名，避免每次在 client/dist、android/build 与版本号目录间找包）
$latestRoot = Assert-Within (Join-Path $releaseRoot 'latest') $releaseRoot
$latestDirs = @('windows', 'android', 'backend')
foreach ($sub in $latestDirs) {
  New-Item -ItemType Directory -Force -Path (Join-Path $latestRoot $sub) | Out-Null
}
$latestCopies = @(
  @{ src = (Join-Path $output "windows/chat-for-world-portable-$version.exe"); dst = (Join-Path $latestRoot 'windows/chat-for-world-portable.exe') },
  @{ src = (Join-Path $output "windows/chat-for-world-setup-$version.exe"); dst = (Join-Path $latestRoot 'windows/chat-for-world-setup.exe') },
  @{ src = (Join-Path $output 'windows/chat-for-world-launcher.exe'); dst = (Join-Path $latestRoot 'windows/chat-for-world-launcher.exe') },
  @{ src = (Join-Path $output "android/chat-for-world-mobile-debug-$version.apk"); dst = (Join-Path $latestRoot 'android/chat-for-world-mobile-debug.apk') },
  @{ src = (Join-Path $output "backend/chat-for-world-backend-$version.zip"); dst = (Join-Path $latestRoot 'backend/chat-for-world-backend.zip') },
  @{ src = $manifestPath; dst = (Join-Path $latestRoot 'manifest.json') }
)
foreach ($item in $latestCopies) {
  if (Test-Path -LiteralPath $item.src) {
    Copy-Item -LiteralPath $item.src -Destination $item.dst -Force
  }
}

Write-Host "统一构建完成：$output" -ForegroundColor Green
Write-Host "固定出口：$latestRoot" -ForegroundColor Green
Write-Host "Manifest：$manifestPath" -ForegroundColor Green
