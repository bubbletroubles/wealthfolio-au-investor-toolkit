<#
.SYNOPSIS
  Start a local Wealthfolio dev host with this add-on hot-reloading, without
  recompiling Rust.

.DESCRIPTION
  Starts, in order, each in its own window and only if not already running:
    1. the add-on dev server (localhost:3001)
    2. the Wealthfolio frontend Vite server (localhost:1420) with add-on dev mode on
    3. the debug Wealthfolio executable built by an earlier `pnpm tauri dev`

  The add-on server starts first because Wealthfolio looks for it once, at start-up.
  The debug executable uses the development identifier (com.teymz.wealthfolio.dev),
  so it never touches production data.

  After pulling Rust changes into the Wealthfolio checkout, run `pnpm tauri dev`
  there once to rebuild the executable.

.PARAMETER WealthfolioDir
  Path to the Wealthfolio source checkout. Defaults to $env:WEALTHFOLIO_DIR, then
  D:\wealthfolio.

.EXAMPLE
  pnpm dev:host
  pwsh -File scripts/dev-host.ps1 -WealthfolioDir C:\src\wealthfolio
#>
param(
  [string]$WealthfolioDir = $(if ($env:WEALTHFOLIO_DIR) { $env:WEALTHFOLIO_DIR } else { 'D:\wealthfolio' })
)

$ErrorActionPreference = 'Stop'
$addonDir = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $WealthfolioDir 'target\debug\wealthfolio-app.exe'

if (-not (Test-Path (Join-Path $WealthfolioDir 'package.json'))) {
  throw "Wealthfolio checkout not found at '$WealthfolioDir'. Pass -WealthfolioDir or set WEALTHFOLIO_DIR."
}
if (-not (Test-Path $exe)) {
  throw "No debug build at '$exe'. Run 'pnpm tauri dev' in $WealthfolioDir once to build it."
}

function Test-Url([string]$Url) {
  try {
    $null = Invoke-WebRequest -Uri $Url -TimeoutSec 2 -UseBasicParsing
    return $true
  } catch {
    return $false
  }
}

function Wait-Url([string]$Url, [string]$Name, [int]$TimeoutSec = 120) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  Write-Host "Waiting for $Name ($Url)..." -NoNewline
  while ((Get-Date) -lt $deadline) {
    if (Test-Url $Url) { Write-Host ' ready'; return }
    Start-Sleep -Milliseconds 500
    Write-Host '.' -NoNewline
  }
  Write-Host ''
  throw "$Name did not start within $TimeoutSec s. Check its window for errors."
}

function Start-Window([string]$Title, [string]$Dir, [string]$Command) {
  # -NoExit keeps the window open so errors stay readable. The folder is passed as the
  # working directory, not written into the command, so a path with a quote still works.
  $safeTitle = $Title -replace "'", "''"
  $script = "`$Host.UI.RawUI.WindowTitle = '$safeTitle'; $Command"
  Start-Process pwsh -WorkingDirectory $Dir -ArgumentList @('-NoExit', '-NoLogo', '-Command', $script) | Out-Null
}

# 1. Add-on dev server
if (Test-Url 'http://localhost:3001/health') {
  Write-Host 'Add-on dev server already running on :3001'
} else {
  Start-Window 'AU Investor: add-on dev server' $addonDir 'pnpm dev:server'
  Wait-Url 'http://localhost:3001/health' 'add-on dev server'
}

# 2. Wealthfolio frontend (the same step `pnpm tauri dev` runs before the app)
if (Test-Url 'http://localhost:1420/') {
  Write-Host 'Wealthfolio frontend already running on :1420 (it must have been started with VITE_ENABLE_ADDON_DEV_MODE=true)'
} else {
  Start-Window 'Wealthfolio: frontend (Vite)' $WealthfolioDir '$env:VITE_ENABLE_ADDON_DEV_MODE = ''true''; pnpm dev:tauri'
  Wait-Url 'http://localhost:1420/' 'Wealthfolio frontend'
}

# 3. Wealthfolio app
if (Get-Process -Name 'wealthfolio-app' -ErrorAction SilentlyContinue) {
  Write-Host 'Wealthfolio dev app already running. Reload it (Ctrl+R) if AU Investor is missing from the sidebar.'
  Write-Host 'Still missing? The frontend on :1420 was started without add-on dev mode: close its window and run pnpm dev:host again.'
} else {
  Start-Process -FilePath $exe -WorkingDirectory $WealthfolioDir | Out-Null
  Write-Host 'Started Wealthfolio (Development). AU Investor should appear in the sidebar.'
}
