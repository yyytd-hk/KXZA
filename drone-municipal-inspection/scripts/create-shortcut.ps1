param(
  [string]$ShortcutPath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$startScript = Join-Path $projectRoot "start.bat"

if (-not (Test-Path -LiteralPath $startScript)) {
  throw "启动脚本不存在：$startScript"
}

if ([string]::IsNullOrWhiteSpace($ShortcutPath)) {
  $ShortcutPath = Join-Path $projectRoot "start-frontend.lnk"
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = $startScript
$shortcut.WorkingDirectory = $projectRoot
$shortcut.Description = "启动空巡城安前端原型"
$shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,21"
$shortcut.Save()

Write-Host "快捷方式已创建：$ShortcutPath"
