# 带校验的更新器 —— 从指定地址取某个 tag 的 zip，核对 SHA256 之后再安装。
#
#   .\update.ps1 -Version 0.5.4
#   .\update.ps1 -Version 0.5.4 -BaseUrl https://ghproxy.net/https://github.com/yuchen-wj/dsh-auto-answer/archive/refs/tags
#   .\update.ps1 -Version 0.5.4 -DryRun
#
# 为什么不直接 `iex (iwr ...)`：那是把任意代码执行权交给那个 URL，镜像被劫持就完了。
# 这里要求先对哈希，哈希值来自仓库/Release 里公布的 checksums.txt，只信任仓库本身。
#
# 没在 checksums.txt 里登记过的版本会被拒绝（除非你明确加 -AllowUnverified）。

param(
  [string]$Version = '',
  [string]$BaseUrl = 'https://github.com/yuchen-wj/dsh-auto-answer/archive/refs/tags',
  [string]$Checksums = '',
  [switch]$AllowUnverified,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Say([string]$m) { Write-Host $m }
function Step([string]$m) { Write-Host ("==> " + $m) }

if (-not $Version) {
  throw "要指定版本，例如：.\update.ps1 -Version 0.5.4`n（版本号见 https://github.com/yuchen-wj/dsh-auto-answer/releases）"
}
$Version = $Version.TrimStart('v')
$tag = "v$Version"
$url = ($BaseUrl.TrimEnd('/')) + "/$tag.zip"

Say "版本   : $tag"
Say "下载自 : $url"
if ($DryRun) { Say "（DryRun：只报告，不下载不安装）" }

# 1) 期望的哈希
Step '读取校验值'
if (-not $Checksums) { $Checksums = Join-Path $PSScriptRoot 'checksums.txt' }
$expected = ''
if ($Checksums -match '^https?://') {
  try {
    $lines = (Invoke-WebRequest -Uri $Checksums -UseBasicParsing -TimeoutSec 60).Content -split "`n"
  } catch {
    throw "拿不到 checksums.txt：$Checksums（$($_.Exception.Message)）"
  }
} elseif (Test-Path $Checksums) {
  $lines = Get-Content $Checksums
} else {
  $lines = @()
  Say "  没找到 checksums.txt（$Checksums）"
}

foreach ($line in $lines) {
  if ($line -match "^\s*$([regex]::Escape($tag))\s+([0-9a-fA-F]{64})\b") { $expected = $Matches[1].ToLower() }
}
if (-not $expected) {
  if (-not $AllowUnverified) {
    throw "$tag 没有在 checksums.txt 里登记哈希，拒绝安装。`n  确认地址可信后可以显式加 -AllowUnverified 覆盖（不推荐）。"
  }
  Say "  ⚠ 未登记哈希，按 -AllowUnverified 继续（下载内容无法校验）"
} else {
  Say "  期望 SHA256: $expected"
}

if ($DryRun) {
  Say ("  would download -> " + $url)
  Say "  would verify SHA256, then run install.ps1 from the extracted folder"
  exit 0
}

# 2) 下载
Step '下载'
$tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("dsh-update-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null
$zip = Join-Path $tmpRoot "dsh-auto-answer-$Version.zip"
try {
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -TimeoutSec 300
} catch {
  throw "下载失败：$url`n$($_.Exception.Message)`n（GitHub 直连不通时试 -BaseUrl 指到镜像）"
}
Say ("  已下载 " + [Math]::Round((Get-Item $zip).Length / 1KB, 1) + " KB")

# 3) 校验
Step '校验 SHA256'
$actual = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLower()
Say "  实际 SHA256: $actual"
if ($expected) {
  if ($actual -ne $expected) {
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    throw "哈希不符，已丢弃下载文件。`n  期望 $expected`n  实际 $actual`n这可能是镜像/content 被改过，换个源或等版本更新。"
  }
  Say "  ✓ 哈希一致"
}

# 4) 解压并安装
Step '解压并安装'
Expand-Archive -Path $zip -DestinationPath $tmpRoot -Force
$src = Get-ChildItem $tmpRoot -Directory | Where-Object { $_.Name -like 'dsh-auto-answer-*' } | Select-Object -First 1
if (-not $src) { throw "压缩包里没找到 dsh-auto-answer-* 目录" }
$installer = Join-Path $src.FullName 'install.ps1'
if (-not (Test-Path $installer)) { throw "压缩包里没有 install.ps1：$installer" }
& powershell -NoProfile -ExecutionPolicy Bypass -File $installer
if ($LASTEXITCODE -ne 0) { throw "install.ps1 退出码 $LASTEXITCODE" }

Remove-Item $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
Say ""
Say "更新完成：$tag。重启 DSH 生效。"
Say "旧版本目录已被 install.ps1 覆盖；数据目录（题库）没动。"
