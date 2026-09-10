[CmdletBinding()]
param(
  [ValidateSet('dev', 'staging', 'production')]
  [string]$Environment = 'dev',
  [switch]$WriteClientDefaults
)

$ErrorActionPreference = 'Stop'

# B19 部署脚本：默认只部署隔离的 dev 环境；生产地址回填必须显式指定。
# 用法：在 server/ 下执行 .\deploy.ps1；首次部署需要 npx wrangler login。
# 注意：首次部署需要 npx wrangler login（浏览器授权用户自己的 Cloudflare 账号）。

Write-Host "== chat for world · 服务端部署（$Environment） ==" -ForegroundColor Cyan
Push-Location "$PSScriptRoot"
$wrangler = Join-Path $PSScriptRoot 'node_modules\.bin\wrangler.cmd'
$wranglerJs = Join-Path $PSScriptRoot 'node_modules\wrangler\bin\wrangler.js'
if (-not (Test-Path -LiteralPath $wrangler)) {
  Write-Host "未找到本地 Wrangler，请先执行 npm install。" -ForegroundColor Red
  Pop-Location; exit 1
}

# Windows 部分环境会把 localhost 解析为 IPv6 ::1，而浏览器回调走 IPv4。
# 没有项目授权缓存时保留现有全局授权，避免用户刚完成登录却被脚本再次要求登录。
$authRoot = Join-Path $PSScriptRoot '.wrangler-auth'
New-Item -ItemType Directory -Force -Path $authRoot | Out-Null
$projectAuth = Join-Path $authRoot '.wrangler\config\default.toml'
if (Test-Path -LiteralPath $projectAuth) {
  $env:XDG_CONFIG_HOME = $authRoot
} else {
  Remove-Item Env:XDG_CONFIG_HOME -ErrorAction SilentlyContinue
}
$env:WRANGLER_SEND_METRICS = 'false'
$env:WRANGLER_SEND_ERROR_REPORTS = 'false'

Write-Host "[1/3] 准备 Wrangler 授权..." -ForegroundColor Yellow
if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_API_TOKEN)) {
  $whoamiOutput = & $wrangler whoami 2>&1 | Out-String
  if ($LASTEXITCODE -eq 0 -and $whoamiOutput -match 'logged in') {
    Write-Host "检测到现有 Wrangler 授权，继续部署。" -ForegroundColor Green
  } else {
    Write-Host "未检测到有效 Wrangler 授权，开始浏览器授权..." -ForegroundColor Yellow
    $env:XDG_CONFIG_HOME = $authRoot
    & node --dns-result-order=ipv4first $wranglerJs login
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
  }
} else {
  Write-Host "使用当前 PowerShell 会话中的 CLOUDFLARE_API_TOKEN（不会写入仓库）。" -ForegroundColor Green
}

Write-Host "[2/3] 部署 Worker + Durable Objects（隔离环境：$Environment）..." -ForegroundColor Yellow
$deployOutput = & $wrangler deploy --config (Join-Path $PSScriptRoot 'wrangler.toml') --env $Environment 2>&1 | Out-String
Write-Host $deployOutput
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }

$workerUrl = [regex]::Match($deployOutput, 'https://[^\s\r\n]+\.workers\.dev').Value.TrimEnd('.', ',', ')')
if ($workerUrl -and $WriteClientDefaults) {
  if ($Environment -ne 'production') {
    throw "只有 production 环境允许回填客户端默认地址；当前为 $Environment。"
  }
  Write-Host "检测到 Worker 地址：$workerUrl" -ForegroundColor Green
  $appPath = Join-Path $PSScriptRoot '..\client\renderer\js\app.js'
  $netPath = Join-Path $PSScriptRoot '..\client\renderer\js\net.js'
  $app = Get-Content -Raw -LiteralPath $appPath
  $app = [regex]::Replace($app, "const DEFAULT_API='[^']+'", "const DEFAULT_API='$workerUrl'")
  Set-Content -LiteralPath $appPath -Value $app -Encoding utf8
  $net = Get-Content -Raw -LiteralPath $netPath
  $net = [regex]::Replace($net, "let API = '[^']+'", "let API = '$workerUrl'")
  $net = [regex]::Replace($net, "return u \|\| '[^']+'", "return u || '$workerUrl'")
  Set-Content -LiteralPath $netPath -Value $net -Encoding utf8
  Write-Host "已回填客户端默认地址；请回到 client/ 重新执行 npm run dist。" -ForegroundColor Green
} elseif ($workerUrl) {
  Write-Host "检测到 Worker 地址：$workerUrl；未修改客户端默认地址（如确需修改，请加 -WriteClientDefaults 且使用 -Environment production）。" -ForegroundColor Green
} else {
  Write-Host "未从 wrangler 输出解析到 workers.dev 地址，请手工回填。" -ForegroundColor Yellow
}

Write-Host "[3/3] 完成。" -ForegroundColor Green
Write-Host @"

把输出的地址（https://chat-for-world-server.<子域>.workers.dev）：
  1. 填入客户端「设置 → 服务器 → 添加」，或
  2. 作为官方默认地址写进 client/renderer/js/app.js 与 net.js 的 OFFICIAL/API 常量后重新打包。
"@
Pop-Location
