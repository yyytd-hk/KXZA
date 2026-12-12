param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$allowedRoot = Split-Path -Parent $projectRoot
$normalizedAllowedRoot = [System.IO.Path]::GetFullPath($allowedRoot).TrimEnd("\") + "\"
$normalizedProjectRoot = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd("\") + "\"

if (-not $normalizedProjectRoot.StartsWith($normalizedAllowedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Project path is outside the approved source root: $projectRoot"
}

$runtimeDirectory = Join-Path $projectRoot "runtime"
$nodeExe = Join-Path $runtimeDirectory "node.exe"

if (-not (Test-Path -LiteralPath $nodeExe)) {
  throw "Node runtime not found. Place node.exe in $runtimeDirectory"
}

$dataDirectory = Join-Path $projectRoot "data"
$cacheDirectory = Join-Path $projectRoot ".cache"
$tempDirectory = Join-Path $cacheDirectory "temp"
$npmCacheDirectory = Join-Path $cacheDirectory "npm"
$browserProfileDirectory = Join-Path $cacheDirectory "browser-profile"

foreach ($directory in @(
  $dataDirectory,
  (Join-Path $dataDirectory "uploads"),
  (Join-Path $dataDirectory "backups"),
  $cacheDirectory,
  $tempDirectory,
  $npmCacheDirectory,
  $browserProfileDirectory
)) {
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$env:KXZA_HOST = "127.0.0.1"
$env:KXZA_PORT = "4173"
$env:KXZA_DATA_DIR = $dataDirectory
$env:KXZA_DATABASE_FILE = Join-Path $dataDirectory "kxza.db"
$env:NPM_CONFIG_CACHE = $npmCacheDirectory
$env:TEMP = $tempDirectory
$env:TMP = $tempDirectory
$env:XDG_CACHE_HOME = $cacheDirectory

$url = "http://$($env:KXZA_HOST):$($env:KXZA_PORT)"
$healthUrl = "$url/api/health"

function Get-KxzaHealth {
  try {
    return Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1 -ErrorAction Stop
  } catch {
    return $null
  }
}

function Test-KxzaHealth($health) {
  return (
    $null -ne $health -and
    $health.code -eq 0 -and
    $health.data.mode -eq "sqlite-database"
  )
}

function Open-KxzaBrowser {
  if ($NoBrowser) {
    return
  }

  $browserCandidates = @()
  if ($env:KXZA_CHROME) {
    $browserCandidates += $env:KXZA_CHROME
  }
  if ($env:ProgramFiles) {
    $browserCandidates += Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"
  }
  if (${env:ProgramFiles(x86)}) {
    $browserCandidates += Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"
  }
  if ($env:LOCALAPPDATA) {
    $browserCandidates += Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"
  }
  if (${env:ProgramFiles(x86)}) {
    $browserCandidates += Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"
  }
  if ($env:ProgramFiles) {
    $browserCandidates += Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"
  }

  $chrome = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($chrome) {
    Start-Process -FilePath $chrome -ArgumentList @(
      "--user-data-dir=`"$browserProfileDirectory`"",
      "--no-first-run",
      "--no-default-browser-check",
      $url
    )
    return
  }

  Write-Warning "Chrome/Edge was not found. Open $url in your browser manually."
}

function Stop-StaleProjectServer {
  $connection = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if (-not $connection) {
    return
  }

  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($connection.OwningProcess)"
  if ($process.ExecutablePath -eq $nodeExe -and $process.CommandLine -match "server\.mjs") {
    Write-Host "[INFO] Stopping stale KXZA server process $($process.ProcessId)..."
    Stop-Process -Id $process.ProcessId -Force
    Start-Sleep -Milliseconds 500
    return
  }

  throw "Port 4173 is occupied by another program (PID $($process.ProcessId))."
}

Write-Host ""
Write-Host "Kongxun Chengan one-click launcher"
Write-Host "Project: $projectRoot"
Write-Host "Node:    $nodeExe"
Write-Host "Data:    $dataDirectory"
Write-Host "Cache:   $cacheDirectory"
Write-Host ""

Write-Host "[INFO] Restarting the project backend to load the latest code..."
Stop-StaleProjectServer | Out-Null

$serverProcess = Start-Process `
  -FilePath $nodeExe `
  -ArgumentList @("server.mjs") `
  -WorkingDirectory $projectRoot `
  -NoNewWindow `
  -PassThru

$ready = $false
for ($attempt = 0; $attempt -lt 80; $attempt++) {
  Start-Sleep -Milliseconds 250
  if ($serverProcess.HasExited) {
    throw "Backend exited before becoming ready. Exit code: $($serverProcess.ExitCode)"
  }
  $health = Get-KxzaHealth
  if (Test-KxzaHealth $health) {
    $ready = $true
    break
  }
}

if (-not $ready) {
  if (-not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id -Force
  }
  throw "Backend health check timed out. Website was not opened."
}

Write-Host "[OK] Backend is ready."
Open-KxzaBrowser
if ($NoBrowser) {
  Write-Host "[OK] Frontend and backend are ready: $url"
} else {
  Write-Host "[OK] Opening frontend: $url"
}
Write-Host ""
Write-Host "Keep this window open while using the system."
Write-Host "Press Ctrl+C or close this window to stop the backend."
Write-Host ""

try {
  Wait-Process -Id $serverProcess.Id
} finally {
  if (-not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id -Force
  }
}
