# Shared helpers for the Hearth scripts. Dot-source this file. Windows PowerShell 5.1 compatible.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Root = Split-Path -Parent $PSScriptRoot
$script:RuntimeDir = Join-Path $Root 'runtime'
$script:OllamaDir = Join-Path $RuntimeDir 'ollama'
$script:OllamaExe = Join-Path $OllamaDir 'ollama.exe'
$script:DownloadDir = Join-Path $RuntimeDir 'downloads'
$script:BrowsersDir = Join-Path $RuntimeDir 'browsers'
$script:DataDir = Join-Path $env:APPDATA 'Hearth'
$script:EnvFile = Join-Path $DataDir 'environment.json'
$script:OllamaPort = 11500
$script:OllamaUrl = "http://127.0.0.1:$OllamaPort"

function Write-Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Write-Ok($m) { Write-Host "  [ok]   $m" -ForegroundColor Green }
function Write-Bad($m) { Write-Host "  [fail] $m" -ForegroundColor Red }
function Write-Note($m) { Write-Host "  [note] $m" -ForegroundColor Yellow }

function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

# Run a native program and throw when it fails.
function Invoke-Native {
  param([string]$File, [string[]]$Arguments)
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$File $($Arguments -join ' ') failed with exit code $LASTEXITCODE" }
}

# The Microsoft Store python alias is not a real Python, so only accept one that reports a version.
function Find-Python {
  $c = @()
  $c += Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "$env:ProgramFiles\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object { $_.VersionInfo.FileVersionRaw } -Descending | ForEach-Object { $_.FullName }
  $c += Get-Command python -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*\WindowsApps\*' } | ForEach-Object { $_.Source }
  foreach ($p in $c) {
    try { $v = & $p --version; if ("$v" -match '^Python 3\.') { return $p } } catch { }
  }
  return $null
}

function Get-HearthEnv {
  if (Test-Path $EnvFile) { return Get-Content $EnvFile -Raw | ConvertFrom-Json }
  return $null
}

# Merge values into environment.json, which tells the installed app where things are.
function Set-HearthEnv([hashtable]$Values) {
  $h = [ordered]@{}
  $old = Get-HearthEnv
  if ($old) { $old.PSObject.Properties | ForEach-Object { $h[$_.Name] = $_.Value } }
  foreach ($k in $Values.Keys) { $h[$k] = $Values[$k] }
  New-Item -ItemType Directory -Force $DataDir | Out-Null
  [IO.File]::WriteAllText($EnvFile, ($h | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
}

function Get-ModelsDir {
  $e = Get-HearthEnv
  if ($e -and $e.modelsDir) { return $e.modelsDir }
  return (Join-Path $Root 'models')
}

function Test-Ollama {
  try { return (Invoke-RestMethod "$OllamaUrl/api/version" -TimeoutSec 3).version } catch { return $null }
}

# Start a private server bound to this PC only. Returns the process when we started it, else $null.
function Start-HearthOllama {
  if (Test-Ollama) { return $null }
  if (-not (Test-Path $OllamaExe)) { throw 'Ollama is not installed. Run scripts\install.ps1 first.' }
  $env:OLLAMA_HOST = "127.0.0.1:$OllamaPort"
  $env:OLLAMA_MODELS = Get-ModelsDir
  $env:OLLAMA_FLASH_ATTENTION = '1'
  $env:OLLAMA_KV_CACHE_TYPE = 'q8_0'
  $env:OLLAMA_NUM_PARALLEL = '1'
  $env:OLLAMA_MAX_LOADED_MODELS = '1'
  $env:OLLAMA_KEEP_ALIVE = '10m'
  $env:OLLAMA_NO_CLOUD = '1'
  New-Item -ItemType Directory -Force (Join-Path $Root 'logs'), $env:OLLAMA_MODELS | Out-Null
  $p = Start-Process $OllamaExe -ArgumentList 'serve' -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $Root 'logs\ollama-scripts.log') -RedirectStandardOutput (Join-Path $Root 'logs\ollama-scripts.out.log')
  for ($i = 0; $i -lt 60; $i++) { if (Test-Ollama) { return $p }; Start-Sleep -Milliseconds 500 }
  throw 'Ollama did not start. See logs\ollama-scripts.log'
}

function Stop-HearthOllama($p) {
  if ($p -and -not $p.HasExited) { & taskkill.exe /PID $p.Id /T /F | Out-Null }
}
