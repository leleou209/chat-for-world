# B19 部署脚本：一键部署官方实例并回填客户端默认地址
# 用法：在 server/ 下执行 npx wrangler deploy 后，把输出的 workers.dev 地址填入下方或客户端设置。
# 注意：首次部署需要 npx wrangler login（浏览器授权用户自己的 Cloudflare 账号）。

Write-Host "== chat for world · 服务端部署 ==" -ForegroundColor Cyan
Push-Location "$PSScriptRoot"

Write-Host "[1/3] 检查 wrangler 登录态..." -ForegroundColor Yellow
npx wrangler whoami
if ($LASTEXITCODE -ne 0) {
  Write-Host "未登录，开始浏览器授权..." -ForegroundColor Yellow
  npx wrangler login
}

Write-Host "[2/3] 部署 Worker + Durable Objects..." -ForegroundColor Yellow
npx wrangler deploy
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }

Write-Host "[3/3] 完成。" -ForegroundColor Green
Write-Host @"

把输出的地址（https://chat-for-world-server.<子域>.workers.dev）：
  1. 填入客户端「设置 → 服务器 → 添加」，或
  2. 作为官方默认地址写进 client/renderer/js/app.js 与 net.js 的 OFFICIAL/API 常量后重新打包。
"@
Pop-Location
