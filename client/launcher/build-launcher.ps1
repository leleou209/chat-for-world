$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'Program.cs'
$output = Join-Path $root 'dist\chat-for-world-launcher.exe'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path -LiteralPath $csc)) {
  throw "未找到 Windows C# 编译器：$csc"
}

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $output) | Out-Null
$icon = Join-Path $root 'build\icon-v2.ico'
& $csc /nologo /target:winexe /optimize+ /win32icon:$icon /out:$output $source
if ($LASTEXITCODE -ne 0) { throw "启动器编译失败（exit $LASTEXITCODE）" }
Write-Host "启动器已生成：$output" -ForegroundColor Green
