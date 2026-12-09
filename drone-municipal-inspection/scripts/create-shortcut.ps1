$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$sourceRoot = Split-Path -Parent $projectRoot
$startScript = Join-Path $projectRoot "start.bat"

if (-not (Test-Path -LiteralPath $startScript)) {
  throw "Start script not found: $startScript"
}

$shell = New-Object -ComObject WScript.Shell
$shortcutPaths = @(
  (Join-Path $projectRoot "start-frontend.lnk"),
  (Join-Path $projectRoot "start-kxza.lnk"),
  (Join-Path $sourceRoot "start-kxza.lnk")
)

foreach ($shortcutPath in $shortcutPaths) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $startScript
  $shortcut.WorkingDirectory = $projectRoot
  $shortcut.Description = "Start Kongxun Chengan frontend and backend"
  $shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,21"
  $shortcut.Save()
  Write-Host "Shortcut created: $shortcutPath"
}
