# dsh-auto-answer 安装器 —— 把仓库装进 DSH，并把它接到 profile 上。
#
#   .\install.ps1                 # 装到 ~/.dsh/plugins/dsh-auto-answer 并接线
#   .\install.ps1 -DryRun         # 只打印要做什么，一个文件都不动
#   .\install.ps1 -Profile desktop
#
# 为什么要给脚本：手工装要 copy 目录、改 profile 的 dependencies 和 bundles 两处，
# 而且**装错位置**（比如装在会话工作区里）会让 PowerShell 执行策略拦住引擎脚本，
# 于是又要拆了重装、再过一遍权限确认。一次跑完省事。

param(
  [string]$Target = (Join-Path $env:USERPROFILE '.dsh\plugins\dsh-auto-answer'),
  [string]$Profile = 'desktop',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$profileDir = Join-Path $env:USERPROFILE ".dsh\profiles\$Profile"
$profilePkg = Join-Path $profileDir 'package.json'

function Say([string]$msg) { Write-Host $msg }
function Step([string]$msg) { Write-Host ("==> " + $msg) }

Say "源目录 : $src"
Say "安装到 : $Target"
Say "profile: $profileDir"
if ($DryRun) { Say "（DryRun：只报告，不写入）" }

if (-not (Test-Path $profilePkg)) {
  throw "找不到 profile 的 package.json：$profilePkg`n先确认 DSH 装过、profile 名字对不对（默认 desktop）。"
}

# 1) 复制（先清旧目录，避免旧文件残留；.git / node_modules / 产物不复制）
Step '复制插件文件'
$exclude = @('.git', 'node_modules', 'work', 'shots', '_tmp', 'debug.log')
if ($DryRun) {
  Say ("  would copy -> {0}（排除 {1}）" -f $Target, ($exclude -join ', '))
} else {
  if (Test-Path $Target) { Remove-Item $Target -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $Target | Out-Null
  $rcArgs = @($src, $Target, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') + ($exclude | ForEach-Object { '/XD'; $_ })
  & robocopy.exe @rcArgs | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy 失败，退出码 $LASTEXITCODE" }
}

# 2) 接 profile：dependencies + dsh.profile.bundles
Step '接线 profile（dependencies + dsh.profile.bundles）'
$raw = [System.IO.File]::ReadAllText($profilePkg, [System.Text.Encoding]::UTF8)
$pkg = $raw | ConvertFrom-Json
$link = "link:" + ($Target -replace '\\', '/')
# 旧包名 -> 新包名：从 quiz-autofill 改名过来的，接线时顺手迁移，别同一个插件挂两份
$renamed = @{ 'quiz-autofill' = 'dsh-auto-answer' }
$depBefore = if ($pkg.dependencies) { $pkg.dependencies.'dsh-auto-answer' } else { $null }
$bundleBefore = if ($pkg.dsh -and $pkg.dsh.profile -and $pkg.dsh.profile.bundles) { @($pkg.dsh.profile.bundles) } else { @() }
Say ("  dependencies.dsh-auto-answer : " + $(if ($depBefore) { $depBefore } else { '（未接线）' }))
Say ("  dsh.profile.bundles          : " + $(if ($bundleBefore.Count) { $bundleBefore -join ', ' } else { '（空）' }))
$bundleAfter = @()
foreach ($b in $bundleBefore) {
  $n = if ($renamed.ContainsKey($b)) { $renamed[$b] } else { $b }
  if ($bundleAfter -notcontains $n) { $bundleAfter += $n }
}
if ($bundleAfter -notcontains 'dsh-auto-answer') { $bundleAfter += 'dsh-auto-answer' }

if ($DryRun) {
  Say "  would set dependency -> $link"
  if ($bundleBefore -notcontains 'dsh-auto-answer') { Say ("  would set bundles -> " + ($bundleAfter -join ', ')) }
} else {
  if (-not $pkg.PSObject.Properties['dependencies']) {
    $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{})
  }
  foreach ($old in $renamed.Keys) {
    if ($pkg.dependencies.PSObject.Properties[$old]) { $pkg.dependencies.PSObject.Properties.Remove($old) }
  }
  $pkg.dependencies | Add-Member -NotePropertyName 'dsh-auto-answer' -NotePropertyValue $link -Force
  if (-not $pkg.PSObject.Properties['dsh']) {
    $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{})
  }
  if (-not $pkg.dsh.PSObject.Properties['profile']) {
    $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{})
  }
  $pkg.dsh.profile | Add-Member -NotePropertyName bundles -NotePropertyValue @($bundleAfter) -Force
  [System.IO.File]::WriteAllText($profilePkg, ($pkg | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding $false))
  Say "  已写入 $profilePkg"
}

# 3) 自检
Step '跑仓库自带 smoke'
if ($DryRun) {
  Say "  would run: node test/smoke.mjs"
} else {
  Push-Location $Target
  try { & node test\smoke.mjs } finally { Pop-Location }
}

Say ""
Say "装好了。重启 DSH 后生效（改 lib/*.js 也要重启；只改 ps/xxt.ps1 不用）。"
Say "数据目录：$env:USERPROFILE\.dsh\auto-answer（题库 bank.json、产物 work\）"
