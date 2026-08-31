# B19 部署脚本：部署 Worker，并可将实际 workers.dev 地址回填客户端默认配置。
# 用法：在 server/ 下执行 .\deploy.ps1；首次部署需要 npx wrangler login。
# 注意：首次部署需要 npx wrangler login（浏览器授权用户自己的 Cloudflare 账号）。

Write-Host "== chat for world · 服务端部署 ==" -ForegroundColor Cyan
Push-Location "$PSScriptRoot"
$wrangler = Join-Path $PSScriptRoot 'node_modules\.bin\wrangler.cmd'
$wranglerJs = Join-Path $PSScriptRoot 'node_modules\wrangler\bin\wrangler.js'
if (-not (Test-Path -LiteralPath $wrangler)) {
  Write-Host "未找到本地 Wrangler，请先执行 npm install。" -ForegroundColor Red
  Pop-Location; exit 1
}

# Windows 部分环境会把 localhost 解析为 IPv6 ::1，而浏览器回调走 IPv4。
# 同时隔离项目授权目录，避免旧的全局 OAuth 刷新令牌卡住登录流程。
$authRoot = Join-Path $PSScriptRoot '.wrangler-auth'
New-Item -ItemType Directory -Force -Path $authRoot | Out-Null
$env:XDG_CONFIG_HOME = $authRoot
$env:WRANGLER_SEND_METRICS = 'false'
$env:WRANGLER_SEND_ERROR_REPORTS = 'false'

Write-Host "[1/3] 准备 Wrangler 授权..." -ForegroundColor Yellow
if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_API_TOKEN)) {
  Write-Host "未检测到 CLOUDFLARE_API_TOKEN，开始浏览器授权..." -ForegroundColor Yellow
  & node --dns-result-order=ipv4first $wranglerJs login
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
} else {
  Write-Host "使用当前 PowerShell 会话中的 CLOUDFLARE_API_TOKEN（不会写入仓库）。" -ForegroundColor Green
}

Write-Host "[2/3] 部署 Worker + Durable Objects..." -ForegroundColor Yellow
$deployOutput = & $wrangler deploy 2>&1 | Out-String
Write-Host $deployOutput
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }

$workerUrl = [regex]::Match($deployOutput, 'https://[^\s\r\n]+\.workers\.dev').Value.TrimEnd('.', ',', ')')
if ($workerUrl) {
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
