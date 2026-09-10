[CmdletBinding()]
param(
  [ValidateSet('dev', 'staging', 'production')]
  [string]$Environment = 'dev',
  [Parameter(Mandatory = $true)]
  [string]$Api,
  [Parameter(Mandatory = $true)]
  [string]$AdminToken,
  [string]$Namespace = 'e2e-',
  [int]$OlderThanDays = 180,
  [switch]$Apply,
  [switch]$PruneAll
)

$ErrorActionPreference = 'Stop'

if ($OlderThanDays -lt 180) {
  throw '出于安全原因，OlderThanDays 不能小于 180。'
}
if ($Environment -ne 'production' -and $Apply -and [string]::IsNullOrWhiteSpace($Namespace) -and -not $PruneAll) {
  throw '非生产环境执行清理必须指定 Namespace；如确需全量清理，请显式使用 -PruneAll。'
}
if ($Environment -eq 'production' -and $PruneAll) {
  throw '生产环境禁止使用 -PruneAll；请使用命名空间或直接调用受审计的生产运维流程。'
}

$base = $Api.TrimEnd('/')
$before = [DateTimeOffset]::UtcNow.AddDays(-$OlderThanDays).ToUnixTimeMilliseconds()
$body = @{ before = $before; dryRun = -not $Apply; namespace = $Namespace.Trim() } | ConvertTo-Json
$headers = @{ 'content-type' = 'application/json'; 'x-admin-token' = $AdminToken }
if ($PruneAll) { $headers['x-admin-confirm'] = 'prune-all' }

if ($Apply) { Write-Host "即将执行 $Environment 清理" -ForegroundColor Yellow } else { Write-Host "预览 $Environment 清理（dry-run）" -ForegroundColor Yellow }
$scope = $Namespace.Trim()
if ([string]::IsNullOrWhiteSpace($scope)) { $scope = '<全部>' }
Write-Host "截止时间：$([DateTimeOffset]::FromUnixTimeMilliseconds($before).ToString('u'))；命名空间：$scope"
$response = Invoke-RestMethod -Method Post -Uri "$base/admin/prune" -Headers $headers -Body $body
$response | ConvertTo-Json -Depth 8
