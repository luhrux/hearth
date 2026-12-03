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

$script:DefaultModel = 'qwen3.6:35b-a3b-coding'

# Where the app was installed, read from its own uninstall entry.
function Get-HearthExe {
  $keys = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | Get-ItemProperty -ErrorAction SilentlyContinue | Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -like "Hearth*" }
  foreach ($k in $keys) {
    $u = "$($k.UninstallString)"
    if ($u -match '^"?(.+?)\\Uninstall Hearth\.exe') { $x = Join-Path $Matches[1] 'Hearth.exe'; if (Test-Path $x) { return $x } }
  }
  return $null
}

# Loads the model and checks an answer, a tool call, the GPU share and the context length.
function Test-HearthModel([string]$Model, [int]$Context = 32768) {
  $opt = @{ num_ctx = $Context; num_predict = 1500; temperature = 0.2 }
  $ask = { param($b) Invoke-RestMethod "$OllamaUrl/api/chat" -Method Post -ContentType 'application/json' -TimeoutSec 600 -Body ($b | ConvertTo-Json -Depth 12) }
  $a = & $ask @{ model = $Model; stream = $false; think = $false; options = $opt; messages = @(@{ role = 'user'; content = 'Write a JavaScript function that reverses a string. Code only.' }) }
  $tool = @{ type = 'function'; function = @{ name = 'read_file'; description = 'Read a file'; parameters = @{ type = 'object'; required = @('path'); properties = @{ path = @{ type = 'string' } } } } }
  $b = & $ask @{ model = $Model; stream = $false; think = $false; options = $opt; tools = @($tool); messages = @(@{ role = 'user'; content = 'What does the file notes/todo.txt say?' }) }
  $l = (Invoke-RestMethod "$OllamaUrl/api/ps").models | Where-Object { $_.name -eq $Model } | Select-Object -First 1
  $call = @($b.message.tool_calls)[0]
  return [pscustomobject]@{
    Answer = ("$($a.message.content)" -match 'function|=>'); Speed = [math]::Round($a.eval_count / $a.eval_duration * 1e9, 1)
    Tools = ($call -and $call.function.name -eq 'read_file' -and "$($call.function.arguments.path)" -match 'todo\.txt')
    Gpu = $(if ($l) { [math]::Round(100 * $l.size_vram / $l.size) } else { 0 }); Context = $(if ($l) { $l.context_length } else { 0 })
  }
}
