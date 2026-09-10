[CmdletBinding()]
param(
  [string]$Root
)

$ErrorActionPreference = 'Stop'
$Root = if ([string]::IsNullOrWhiteSpace($Root)) { Join-Path $PSScriptRoot '..' } else { $Root }
$Root = [IO.Path]::GetFullPath($Root)
Add-Type -AssemblyName System.Drawing

$assets = @(
  @{ Path = 'client/build/brand/app-icon-16.png'; Width = 16; Height = 16 },
  @{ Path = 'client/build/brand/app-icon-32.png'; Width = 32; Height = 32 },
  @{ Path = 'client/build/brand/app-icon-48.png'; Width = 48; Height = 48 },
  @{ Path = 'client/build/brand/app-icon-64.png'; Width = 64; Height = 64 },
  @{ Path = 'client/build/brand/app-icon-128.png'; Width = 128; Height = 128 },
  @{ Path = 'client/build/brand/app-icon-256.png'; Width = 256; Height = 256 },
  @{ Path = 'client/build/brand/app-icon-512.png'; Width = 512; Height = 512 },
  @{ Path = 'client/build/brand/app-icon-1024.png'; Width = 1024; Height = 1024 },
  @{ Path = 'client/build/brand/brand-emblem.png'; Width = 1254; Height = 1254 },
  @{ Path = 'client/build/brand/mascot-bubble-whale.png'; Width = 1254; Height = 1254 },
  @{ Path = 'client/build/icon-v2.ico'; Width = 256; Height = 256 }
)

$results = @()
foreach ($asset in $assets) {
  $full = Join-Path $Root $asset.Path
  if (-not (Test-Path -LiteralPath $full)) { throw "品牌资源缺失：$($asset.Path)" }
  $image = [System.Drawing.Image]::FromFile($full)
  try {
    if ($image.Width -ne $asset.Width -or $image.Height -ne $asset.Height) {
      throw "尺寸不符合：$($asset.Path) 实际 $($image.Width)x$($image.Height)，预期 $($asset.Width)x$($asset.Height)"
    }
    $bitmap = [System.Drawing.Bitmap]$image
    $corners = @(
      $bitmap.GetPixel(0, 0),
      $bitmap.GetPixel($bitmap.Width - 1, 0),
      $bitmap.GetPixel(0, $bitmap.Height - 1),
      $bitmap.GetPixel($bitmap.Width - 1, $bitmap.Height - 1)
    )
    $cornerAlpha = @($corners | ForEach-Object { [int]$_.A })
    # 允许抗锯齿残留的极低 alpha，但禁止角落出现不透明背景块。
    if (($cornerAlpha | Where-Object { $_ -gt 8 }).Count -gt 0) {
      throw "透明背景检查失败：$($asset.Path) 角落 alpha=$($cornerAlpha -join ',')"
    }
    $transparentPixels = 0
    for ($y = 0; $y -lt $bitmap.Height; $y += [Math]::Max(1, [Math]::Floor($bitmap.Height / 64))) {
      for ($x = 0; $x -lt $bitmap.Width; $x += [Math]::Max(1, [Math]::Floor($bitmap.Width / 64))) {
        if ($bitmap.GetPixel($x, $y).A -eq 0) { $transparentPixels++ }
      }
    }
    if ($transparentPixels -eq 0) { throw "资源没有透明像素：$($asset.Path)" }
    $results += [pscustomobject]@{ path = $asset.Path; size = "$($image.Width)x$($image.Height)"; cornerAlpha = ($cornerAlpha -join ','); sampledTransparent = $transparentPixels }
  } finally {
    $image.Dispose()
  }
}

foreach ($pair in @(
  @('client/build/brand/app-icon-128.png', 'mobile/assets/app-icon-128.png'),
  @('client/build/brand/mascot-bubble-whale.png', 'mobile/assets/mascot-bubble-whale.png')
)) {
  $left = (Get-FileHash (Join-Path $Root $pair[0]) -Algorithm SHA256).Hash
  $right = (Get-FileHash (Join-Path $Root $pair[1]) -Algorithm SHA256).Hash
  if ($left -ne $right) { throw "桌面/移动品牌资源不一致：$($pair[0]) <> $($pair[1])" }
}

Write-Output ([ordered]@{ ok = $true; assets = $results; synchronized = $true } | ConvertTo-Json -Depth 6)
