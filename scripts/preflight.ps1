[CmdletBinding()]
param(
  [switch]$Build,
  [switch]$RequireAdb,
  [switch]$SkipDevice,
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$release = Join-Path $root 'release/chat-for-world-0.1.0'
$apk = Join-Path $release 'android/chat-for-world-mobile-debug-0.1.0.apk'
$packageName = 'com.chatforworld.mobile.debug'

function Invoke-Capture {
  param(
    [Parameter(Mandatory = $true)][string]$File,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory = $true)][string]$WorkingDirectory
  )
  Push-Location $WorkingDirectory
  $previousErrorAction = $ErrorActionPreference
  try {
    # PowerShell 5.1 将原生程序 stderr 包装成 ErrorRecord；ADB/Gradle 的诊断输出不应中断预检。
    $ErrorActionPreference = 'Continue'
    $text = (& $File @Arguments 2>&1 | Out-String).Trim()
    $code = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }
    return [pscustomobject]@{ code = $code; text = $text }
  } finally {
    $ErrorActionPreference = $previousErrorAction
    Pop-Location
  }
}

function Add-Check {
  param([string]$Name, [bool]$Ok, [string]$Detail)
  $script:checks += [pscustomobject]@{ name = $Name; ok = $Ok; detail = $Detail }
}

function Assert-Within {
  param([string]$Path, [string]$Parent)
  $fullPath = [IO.Path]::GetFullPath($Path)
  $fullParent = [IO.Path]::GetFullPath($Parent).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $fullPath.StartsWith($fullParent, [StringComparison]::OrdinalIgnoreCase)) {
    throw "拒绝写入范围外路径：$fullPath"
  }
  return $fullPath
}

$checks = @()
$nodeFiles = @(
  'client/renderer/js/app.js',
  'client/renderer/js/net.js',
  'client/attachments.js',
  'mobile/app.js',
  'mobile/net.js',
  'server/src/worker.js',
  'server/src/dos.js',
  'server/src/shard.js',
  'server/src/admin-do.js',
  'server/src/nick-index-do.js',
  'server/src/alias-do.js',
  'scripts/test-prune.mjs',
  'scripts/test-schema.mjs',
  'scripts/test-recovery.mjs',
  'scripts/test-devices.mjs',
  'scripts/test-attachments.cjs',
  'scripts/test-attachment-schema.mjs',
  'scripts/test-attachment-controls.mjs',
  'scripts/test-android-file-chooser.mjs',
  'scripts/test-attachment-thumbnail.mjs',
  'scripts/test-share-queue.mjs',
  'scripts/test-attachment-resource-guards.mjs',
  'scripts/test-attachment-resume.mjs',
  'scripts/test-mobile-attachment-binary.mjs',
  'scripts/test-mobile-file-share.mjs',
  'scripts/test-server-hardening.mjs',
  'scripts/test-shard.mjs',
  'scripts/test-cluster-admin.mjs',
  'scripts/test-shard-routing.mjs',
  'scripts/test-nick-index.mjs',
  'scripts/test-user-sharding.mjs',
  'scripts/test-renumber.mjs',
  'scripts/lib/server-doubles.mjs',
  'scripts/mutation-check-server.mjs',
  'scripts/mutation-check-docs.mjs',
  'scripts/check-terminology.mjs',
  'scripts/check-plan.mjs'
)
foreach ($relative in $nodeFiles) {
  $result = Invoke-Capture 'node' @('--check', $relative) $root
  Add-Check "node --check $relative" ($result.code -eq 0) ($result.text | Select-Object -Last 1)
}

$prune = Invoke-Capture 'npm.cmd' @('run', 'test:prune') (Join-Path $root 'server')
Add-Check 'server test:prune' ($prune.code -eq 0) ($prune.text | Select-Object -Last 8)
$schema = Invoke-Capture 'npm.cmd' @('run', 'test:schema') (Join-Path $root 'server')
Add-Check 'server test:schema' ($schema.code -eq 0) ($schema.text | Select-Object -Last 8)

$recovery = Invoke-Capture 'npm.cmd' @('run', 'test:recovery', '--', '--output', 'output/verification/G3/20260902/recovery-result.json') (Join-Path $root 'server')
Add-Check 'server test:recovery' ($recovery.code -eq 0) ($recovery.text | Select-Object -Last 12)
$devices = Invoke-Capture 'npm.cmd' @('run', 'test:devices', '--', '--output', 'output/verification/G3/20260902/devices-result.json') (Join-Path $root 'server')
Add-Check 'server test:devices' ($devices.code -eq 0) ($devices.text | Select-Object -Last 12)

$attachments = Invoke-Capture 'node' @('scripts/test-attachments.cjs') $root
Add-Check 'client attachment cache regression' ($attachments.code -eq 0) ($attachments.text | Select-Object -Last 12)

$attachmentSchema = Invoke-Capture 'node' @('scripts/test-attachment-schema.mjs') $root
Add-Check 'attachment envelope schema regression' ($attachmentSchema.code -eq 0) ($attachmentSchema.text | Select-Object -Last 14)
$attachmentControls = Invoke-Capture 'node' @('scripts/test-attachment-controls.mjs') $root
Add-Check 'attachment transfer controls regression' ($attachmentControls.code -eq 0) ($attachmentControls.text | Select-Object -Last 14)
$androidFileChooser = Invoke-Capture 'node' @('scripts/test-android-file-chooser.mjs') $root
Add-Check 'Android system file chooser wiring' ($androidFileChooser.code -eq 0) ($androidFileChooser.text | Select-Object -Last 14)
$attachmentThumbnail = Invoke-Capture 'node' @('scripts/test-attachment-thumbnail.mjs') $root
Add-Check 'attachment thumbnail wiring' ($attachmentThumbnail.code -eq 0) ($attachmentThumbnail.text | Select-Object -Last 14)
$shareQueue = Invoke-Capture 'node' @('scripts/test-share-queue.mjs') $root
Add-Check 'shared attachment concurrency wiring' ($shareQueue.code -eq 0) ($shareQueue.text | Select-Object -Last 14)
$attachmentGuards = Invoke-Capture 'node' @('scripts/test-attachment-resource-guards.mjs') $root
Add-Check 'attachment resource guard regression' ($attachmentGuards.code -eq 0) ($attachmentGuards.text | Select-Object -Last 14)
$mobileFileShare = Invoke-Capture 'node' @('scripts/test-mobile-file-share.mjs') $root
Add-Check 'mobile system file share wiring' ($mobileFileShare.code -eq 0) ($mobileFileShare.text | Select-Object -Last 14)
$attachmentResume = Invoke-Capture 'node' @('scripts/test-attachment-resume.mjs') $root
Add-Check 'attachment resume wiring' ($attachmentResume.code -eq 0) ($attachmentResume.text | Select-Object -Last 14)
$mobileAttachmentBinary = Invoke-Capture 'node' @('scripts/test-mobile-attachment-binary.mjs') $root
Add-Check 'mobile binary attachment cache wiring' ($mobileAttachmentBinary.code -eq 0) ($mobileAttachmentBinary.text | Select-Object -Last 14)

# 服务端 P0 加固：管理面绕过、昵称全表扫描、分页清理、连接抢占、身份码随机源。
$serverHardening = Invoke-Capture 'node' @('scripts/test-server-hardening.mjs') $root
Add-Check 'server P0 hardening regression' ($serverHardening.code -eq 0) ($serverHardening.text | Select-Object -Last 16)
# 路由号编解码（G4-K02）：多 rank 往返、拒绝/接受镜像用例、精度护栏、昵称桶分布。
$shardGate = Invoke-Capture 'node' @('scripts/test-shard.mjs') $root
Add-Check 'route-id shard codec regression' ($shardGate.code -eq 0) ($shardGate.text | Select-Object -Last 14)
# 集群管理面（G4-K03）：AdminDO 认证、台号只追加不复用、锁定与全局配额、凭证字段不外泄。
$clusterGate = Invoke-Capture 'node' @('scripts/test-cluster-admin.mjs') $root
Add-Check 'AdminDO cluster management regression' ($clusterGate.code -eq 0) ($clusterGate.text | Select-Object -Last 16)
# 信令/中继按台分片的入口路由（G4-K04a）：按 to 路由、body 重建、无效码零触达、管理清理扇出。
$routingGate = Invoke-Capture 'node' @('scripts/test-shard-routing.mjs') $root
Add-Check 'signal/relay per-server routing regression' ($routingGate.code -eq 0) ($routingGate.text | Select-Object -Last 18)
# 昵称唯一性锁（G4-K05）：租约三步协议、不 commit 可被第二次注册接管、过期不等于无主、
# commit/release/adopt 只认持有者、错桶拒收、两条内部回查口与锁本身都要令牌。
$lockGate = Invoke-Capture 'node' @('scripts/test-nick-index.mjs') $root
Add-Check 'NickIndex uniqueness lock regression' ($lockGate.code -eq 0) ($lockGate.text | Select-Object -Last 18)
# 账号存储按台分片与每台 100 人硬上限（G4-K04b）：并发不超卖、用户位散开、满台换台与追加。
$capacityGate = Invoke-Capture 'node' @('scripts/test-user-sharding.mjs') $root
Add-Check 'per-server account capacity regression' ($capacityGate.code -eq 0) ($capacityGate.text | Select-Object -Last 18)
# 存量账号被动换号与旧号投递（G4-K04c）：别名状态机、旧码 send/ws、180 天点名失败、失败补偿、并发不重复。
$renumberGate = Invoke-Capture 'node' @('scripts/test-renumber.mjs') $root
Add-Check 'legacy route-id renumbering and alias delivery' ($renumberGate.code -eq 0) ($renumberGate.text | Select-Object -Last 20)
# 搜索按昵称解析 + 加好友寻址契约（G4-K06 / G4-K11）：1 路无扇出、死条目自愈、拒收裸 fp/routeId、按目标台试码限流。
$searchVerifyGate = Invoke-Capture 'node' @('scripts/test-search-verify.mjs') $root
Add-Check 'cluster search and nickname verify contract' ($searchVerifyGate.code -eq 0) ($searchVerifyGate.text | Select-Object -Last 20)
# 只读与受控管理面（G4-K07）：全端点认证、零凭证字段外泄、单台安全投影、审计分页且无明文令牌/完整 IP。
$adminApiGate = Invoke-Capture 'node' @('scripts/test-admin-api.mjs') $root
Add-Check 'cluster admin read/write and audit API' ($adminApiGate.code -eq 0) ($adminApiGate.text | Select-Object -Last 20)
# 身份码凭证与双维防暴力冷却（G4-K08）：12 位 CFW 校验位、无密码注册签发、只存哈希、IP/昵称双维失败锁定。
$credAuthGate = Invoke-Capture 'node' @('scripts/test-credential-auth.mjs') $root
Add-Check 'credential code and dual-dimension lockout' ($credAuthGate.code -eq 0) ($credAuthGate.text | Select-Object -Last 20)
# X25519 密钥持有证明与无状态 Session Token（G4-K09）：握手放行、防重放、401/403 零 DO、生产 fail-closed 503。
$sessionAuthGate = Invoke-Capture 'node' @('scripts/test-session-auth.mjs') $root
Add-Check 'X25519 key possession and session token auth' ($sessionAuthGate.code -eq 0) ($sessionAuthGate.text | Select-Object -Last 20)
# 服务器网络多跳中继协议留位（G4-K10）：hopLimit 递减、零持久化不 stash、501 契约。
$forwardGate = Invoke-Capture 'node' @('scripts/test-relay-forward.mjs') $root
Add-Check 'inter-cluster relay forward reservation' ($forwardGate.code -eq 0) ($forwardGate.text | Select-Object -Last 16)
# 变异检查：逐条撤掉修复后对应门禁必须转红，防止断言空转；脚本自身负责还原并逐字节校验。
$serverMutation = Invoke-Capture 'node' @('scripts/mutation-check-server.mjs') $root
Add-Check 'server hardening gates are falsifiable (mutation check)' (($serverMutation.code -eq 0) -and ($serverMutation.text -match '"restoredByteIdentical":\s*true')) ($serverMutation.text | Select-Object -Last 10)

$brand = Invoke-Capture (Get-Command powershell.exe -ErrorAction Stop).Source @('-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'scripts/check-brand-assets.ps1')) $root
Add-Check 'brand asset transparency and sync' ($brand.code -eq 0) ($brand.text | Select-Object -Last 14)

# 服务端 Worker 打包检查。**必须显式 -c server/wrangler.toml**：mobile-gateway 没有自己的配置文件，
# 网关就是仓库根的 wrangler.jsonc，从 server/ 目录跑 wrangler 会向上找到根配置，于是"打包通过"验的
# 其实是网关（产物里一个 DO 类都没有）。并要求四个 DO 绑定都出现，缺一个就红——这条检查本身可自证。
$bundleOut = Join-Path $root 'output/wd-preflight'
$serverBundle = Invoke-Capture 'npx.cmd' @('--no-install', 'wrangler', 'deploy', '-c', 'server/wrangler.toml', '--dry-run', '--outdir', 'output/wd-preflight') $root
$bundleMissing = @()
if ($serverBundle.code -ne 0) { $bundleMissing += 'wrangler 退出码非 0' }
foreach ($doClass in @('RegistryDO', 'SignalDO', 'RelayDO', 'AdminDO', 'NickIndexDO', 'AliasDO')) {
  $pattern = 'env\.[A-Z_]+ \(' + $doClass + '\)'
  if ($serverBundle.text -notmatch $pattern) { $bundleMissing += ("绑定缺失 " + $doClass) }
}
Add-Check 'server worker bundles all six DO bindings' ($bundleMissing.Count -eq 0) (($bundleMissing -join '; ') + ' | ' + ($serverBundle.text | Select-Object -Last 10))
if (Test-Path -LiteralPath $bundleOut) { Remove-Item -LiteralPath $bundleOut -Recurse -Force }

$planCheck = Invoke-Capture 'node' @('scripts/check-plan.mjs') $root
Add-Check 'plan/history consistency' ($planCheck.code -eq 0) ($planCheck.text | Select-Object -Last 12)
# 术语门禁：「身份码」曾同时指路由号与登录凭证，是集群/认证设计反复出错的根源。
$terminology = Invoke-Capture 'node' @('scripts/check-terminology.mjs') $root
Add-Check 'terminology: route-id vs credential-code' ($terminology.code -eq 0) ($terminology.text | Select-Object -Last 16)
# check-plan 自身的章节引用规则也要能红：新加的门禁最容易失效成「永远通过」的死代码。
$docsMutation = Invoke-Capture 'node' @('scripts/mutation-check-docs.mjs') $root
Add-Check 'plan section-link gate is falsifiable' (($docsMutation.code -eq 0) -and ($docsMutation.text -match '"restoredByteIdentical":\s*true')) ($docsMutation.text | Select-Object -Last 10)

if ($Build) {
  $build = Invoke-Capture (Get-Command powershell.exe -ErrorAction Stop).Source @('-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'scripts/build-all.ps1')) $root
  Add-Check 'build-all' ($build.code -eq 0) ($build.text | Select-Object -Last 8)
}

$verify = Invoke-Capture (Get-Command powershell.exe -ErrorAction Stop).Source @('-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'scripts/verify-release.ps1'), '-AllowDirty') $root
Add-Check 'verify-release' ($verify.code -eq 0) ($verify.text | Select-Object -Last 8)

$deviceDetail = '未执行'
if (-not $SkipDevice) {
  $adbCommand = Get-Command adb.exe -ErrorAction SilentlyContinue
  $adb = if ($adbCommand) { $adbCommand.Source } else { 'C:\Users\zongy\AppData\Local\Android\Sdk\platform-tools\adb.exe' }
  if (-not (Test-Path -LiteralPath $adb)) {
    $deviceDetail = '找不到 adb'
    Add-Check 'ADB device' (-not $RequireAdb) $deviceDetail
  } else {
    $deviceList = Invoke-Capture $adb @('devices') $root
    $serial = ($deviceList.text -split "`r?`n" | Where-Object { $_ -match "`tdevice$" } | Select-Object -First 1) -replace "`tdevice$", ''
    if ([string]::IsNullOrWhiteSpace($serial)) {
      $deviceDetail = '没有处于 device 状态的设备'
      Add-Check 'ADB device' (-not $RequireAdb) $deviceDetail
    } elseif (-not (Test-Path -LiteralPath $apk)) {
      $deviceDetail = '当前 release APK 不存在'
      Add-Check 'ADB APK' $false $deviceDetail
    } else {
      $install = Invoke-Capture $adb @('-s', $serial, 'install', '-r', $apk) $root
      Add-Check 'ADB install debug APK' ($install.code -eq 0 -and $install.text -match 'Success') ($install.text | Select-Object -Last 2)
      $stop = Invoke-Capture $adb @('-s', $serial, 'shell', 'am', 'force-stop', $packageName) $root
      $start = Invoke-Capture $adb @('-s', $serial, 'shell', 'monkey', '-p', $packageName, '1') $root
      Start-Sleep -Seconds 2
      $activity = Invoke-Capture $adb @('-s', $serial, 'shell', 'dumpsys', 'activity', 'activities') $root
      # Android 10/厂商系统有时输出 ResumedActivity，有时输出 mResumedActivity；两者都表示当前前台 Activity。
      $resumed = $activity.text -match '(?m)(?:mResumedActivity|ResumedActivity)\s*:.*MainActivity'
      Add-Check 'ADB MainActivity resumed' ($stop.code -eq 0 -and $start.code -eq 0 -and $resumed) (($activity.text -split "`r?`n" | Where-Object { $_ -match '(?:mResumedActivity|ResumedActivity).*MainActivity' } | Select-Object -First 1))
      $background = Invoke-Capture $adb @('-s', $serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME') $root
      Start-Sleep -Seconds 1
      $resumeStart = Invoke-Capture $adb @('-s', $serial, 'shell', 'monkey', '-p', $packageName, '1') $root
      Start-Sleep -Seconds 1
      $resumeActivity = Invoke-Capture $adb @('-s', $serial, 'shell', 'dumpsys', 'activity', 'activities') $root
      $resumedAfterBackground = $resumeActivity.text -match '(?m)(?:mResumedActivity|ResumedActivity)\s*:.*MainActivity'
      Add-Check 'ADB background/foreground resume' ($background.code -eq 0 -and $resumeStart.code -eq 0 -and $resumedAfterBackground) (($resumeActivity.text -split "`r?`n" | Where-Object { $_ -match '(?:mResumedActivity|ResumedActivity).*MainActivity' } | Select-Object -First 1))
      $logcat = Invoke-Capture $adb @('-s', $serial, 'logcat', '-d', '-t', '700') $root
      $bad = @($logcat.text -split "`r?`n" | Where-Object { $_ -match 'FATAL EXCEPTION|Uncaught (?:Type|Syntax)Error|CfwNative .*could not' })
      $logDetail = '未发现应用级崩溃或原生桥错误'
      if ($bad.Count) { $logDetail = ($bad | Select-Object -Last 5) -join "`n" }
      Add-Check 'ADB recent logcat' ($logcat.code -eq 0 -and $bad.Count -eq 0) $logDetail
      $deviceDetail = "$serial; 安装/启动/前后台恢复/logcat 已执行"
    }
  }
} else {
  Add-Check 'ADB device' $false '按参数跳过'
}

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
  $OutputRoot = Join-Path $root ('output/verification/G5/' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$reportDir = Assert-Within $OutputRoot (Join-Path $root 'output/verification/G5')
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$manifestPath = Join-Path $release 'manifest.json'
$manifest = if (Test-Path -LiteralPath $manifestPath) { Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json } else { $null }
$report = [ordered]@{
  task = 'G5-R04'
  generatedAt = (Get-Date).ToUniversalTime().ToString('o')
  buildRequested = [bool]$Build
  device = $deviceDetail
  checks = @($checks)
  allChecksPassed = (@($checks | Where-Object { -not $_.ok }).Count -eq 0)
  limitations = @(
    '本脚本默认只覆盖本机协议/语法/产物和单台 ADB 设备；没有把单机启动当作双设备通过。',
    'Playwright 页面回归和 client/joint-test.mjs 双实例联测需单独提供运行中的浏览器/客户端实例。',
    '当前 manifest 若 sourceDirty=true 仍只能作为联调产物。'
  )
  manifest = if ($manifest) { @{ version = $manifest.version; generatedAt = $manifest.generatedAt; sourceDirty = $manifest.sourceDirty; artifacts = $manifest.artifacts } } else { $null }
}
$report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $reportDir 'result.json') -Encoding utf8
$lines = @('# G5-R04 自动预检记录', '', "- 生成时间：$($report.generatedAt)", "- 设备：$deviceDetail", "- 总体：$([bool]$report.allChecksPassed)", '')
foreach ($check in $checks) {
  $mark = ' '
  if ($check.ok) { $mark = 'x' }
  $lines += "- [$mark] $($check.name)：$($check.detail)"
}
$lines += @('', '## 限制', '')
$lines += $report.limitations | ForEach-Object { "- $_" }
$lines | Set-Content -LiteralPath (Join-Path $reportDir 'result.md') -Encoding utf8
Write-Output ($report | ConvertTo-Json -Depth 10)
if (-not $report.allChecksPassed) { exit 1 }
